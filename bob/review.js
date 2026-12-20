import { applyBan, eligibleBans, isBanned, noteAbuse } from './bans.js'
import { enqueue, repeatedPaste } from './queue.js'
import { hasSlur } from './slurs.js'

export function submit(sql, prompt, { network, viewerId }, cursor, now = Date.now()) {
  if (isBanned(sql, network, now))
    return { status: 403, error: 'Posting from this network is temporarily disabled.' }
  const slur = hasSlur(prompt)
  const duplicate =
    !slur &&
    prompt.length >= 512 &&
    repeatedPaste(
      prompt,
      sql.exec('SELECT prompt,status FROM turns ORDER BY id DESC LIMIT 32').toArray(),
    )
  if (slur || duplicate) {
    noteAbuse(sql, network, viewerId, slur ? 'slur' : 'repeat', now)
    return slur
      ? { status: 422, error: 'Please remove slurs before sending.' }
      : { status: 429, error: 'That long message is already in the room.' }
  }
  return enqueue(sql, prompt, 'visitor-' + (network ?? 'unknown'), cursor, now, viewerId)
}

// Only a separate server-initiated turn can call this tool. The model gets
// aggregate evidence and opaque browser IDs. No guest text goes to the reviewer.
export async function review(sql, runner, now = Date.now()) {
  const candidates = eligibleBans(sql, now).slice(0, 8)
  if (!candidates.length) return 0
  const gate = sql.exec("SELECT until_ms FROM limits WHERE k='review'").toArray()[0]
  if (gate?.until_ms > now) return 0
  sql.exec("INSERT OR REPLACE INTO limits VALUES ('review',1,?)", now + 60000)
  const prompt =
    'As moderator of a public chat, choose which IDs warrant a temporary posting restriction for repeated abuse. Counts are rejected attempts in the last ten minutes. Ordinary profanity is allowed. Use the ban_ip tool only for repeated slurs or persistent duplicate flooding. A ban affects everyone sharing the address for one hour. Return only one JSON object {"ban_ip":["ID"]}, with an empty list for no action. Evidence: ' +
    JSON.stringify(candidates)
  const result = await runner.turn(prompt, [], true)
  let ids
  try {
    const value = JSON.parse(result.reply.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''))
    ids = value.ban_ip
  } catch {
    return 0
  }
  if (!Array.isArray(ids) || ids.length > candidates.length) return 0
  let count = 0
  for (const guest of new Set(ids)) {
    if (candidates.some((row) => row.guestId === guest) && applyBan(sql, guest)) count++
  }
  return count
}
