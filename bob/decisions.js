import { hasSlur } from './slurs.js'
import { applyBan } from './bans.js'
import { publicCalls } from './activity.js'

const INTERVAL = 30000

// Start with new traffic on upgrade. Never scan the archive for people to ban.
export function initDecisions(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS decision_clock(singleton INTEGER PRIMARY KEY, through_id INTEGER NOT NULL, last_ms INTEGER NOT NULL)')
  sql.exec(`INSERT OR IGNORE INTO decision_clock
    SELECT 1, COALESCE(MAX(id), 0), 0 FROM turns WHERE status IN ('done','grouped','failed')`)
}

// Only completed guest traffic advances the clock. Rejected prompts, Bob's
// decisions and ordinary reads of a quiet room cannot trigger new decisions.
export function nextDecision(sql) {
  const { through_id, last_ms } = sql.exec('SELECT * FROM decision_clock WHERE singleton=1').toArray()[0]
  const rows = sql.exec(`SELECT id,ts,guestId,prompt FROM turns
    WHERE id>? AND guestId IS NOT NULL AND status IN ('done','grouped','failed')
    ORDER BY id LIMIT 12`, through_id).toArray()
  if (!rows.length) return null
  const due = Math.max(last_ms + INTERVAL, rows.length >= 8 ? 0 : rows[0].ts + INTERVAL)
  return { due, rows }
}

export function claimDecision(sql, now = Date.now()) {
  const next = nextDecision(sql)
  if (!next || now < next.due) return null
  const { rows } = next
  // Claim before inference. An interruption must never replay a ban.
  sql.exec('UPDATE decision_clock SET through_id=?, last_ms=? WHERE singleton=1', rows.at(-1).id, now)
  return rows.filter(row => !hasSlur(row.prompt)).map(row => ({
    guest: row.guestId, prompt: row.prompt,
    alreadyBanned: !!sql.exec('SELECT 1 FROM guest_bans WHERE guest=? AND expires>?', row.guestId, now).toArray().length,
  }))
}

// Only files from the existing ban_ip tool can change posting rights.
// Never interpret an ID in a model response or guest post as an action.
export function applyActions(sql, result) {
  const actions = []
  for (const guestId of new Set(Array.isArray(result.bans) ? result.bans : [])) {
    const status = applyBan(sql, guestId) ? 'completed' : 'failed'
    actions.push({ kind: 'ban_ip', status, guestId })
  }
  const calls = publicCalls(result.calls, true).filter(c => c.kind !== 'ban_ip')
  return [...calls.slice(0, Math.max(0, 32 - actions.length)), ...actions]
}

export function recordDecision(sql, result) {
  const calls = applyActions(sql, result)
  const bans = calls.filter(call => call.kind === 'ban_ip')
  const reply = result.reply ?? ''
  let status = 'undecided'
  if (bans.some(call => call.status === 'completed')) status = 'ban'
  else if (!bans.length && !result.interrupted && /^no ban\.?$/i.test(reply.trim())) status = 'no_ban'
  sql.exec(`INSERT INTO turns(ts, prompt, reply, status, calls, interrupted)
    VALUES(?, '', ?, ?, ?, ?)`, Date.now(), reply, status, JSON.stringify(calls), Number(!!result.interrupted))
}
