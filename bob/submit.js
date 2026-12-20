import { isBanned, rememberGuest } from './bans.js'
import { enqueue, repeatedPaste } from './queue.js'
import { hasSlur } from './slurs.js'

export function submit(sql, prompt, { network, viewerId }, cursor, now = Date.now()) {
  if (isBanned(sql, network, now, viewerId))
    return { status: 403, error: 'Posting from this network is temporarily disabled.' }
  const slur = hasSlur(prompt)
  const duplicate =
    !slur &&
    prompt.length >= 512 &&
    repeatedPaste(
      prompt,
      sql.exec("SELECT prompt,status FROM turns WHERE prompt != '' ORDER BY id DESC LIMIT 32").toArray(),
    )
  if (slur || duplicate) {
    return slur
      ? { status: 422, error: 'Please remove slurs before sending.' }
      : { status: 429, error: 'That long message is already in the room.' }
  }
  const result = enqueue(sql, prompt, 'visitor-' + (network ?? 'unknown'), cursor, now, viewerId)
  if (result.status === 202) rememberGuest(sql, network, viewerId, now)
  return result
}
