import { initBans } from './bans.js'
import { initDecisions, nextDecision, claimDecision, restoreDecision, recordDecision, applyActions } from './decisions.js'
import { publicCalls } from './activity.js'
import { hasSlur } from './slurs.js'
import { contextTurns } from './moderation.js'
import { replyText, recent, MAX_PROMPT } from './room.js'
import { historyPage } from './history.js'

export function initRoom(sql) {
  initBans(sql)
  sql.exec(
    'CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, prompt TEXT, reply TEXT)',
  )
  const cols = sql
    .exec('PRAGMA table_info(turns)')
    .toArray()
    .map((c) => c.name)
  if (!cols.includes('interrupted')) sql.exec('ALTER TABLE turns ADD COLUMN interrupted INTEGER DEFAULT 0')
  if (!cols.includes('calls')) sql.exec('ALTER TABLE turns ADD COLUMN calls TEXT')
  if (!cols.includes('guestId')) sql.exec('ALTER TABLE turns ADD COLUMN guestId TEXT')
  if (!cols.includes('status'))
    sql.exec("ALTER TABLE turns ADD COLUMN status TEXT NOT NULL DEFAULT 'done'")
  if (!cols.includes('images'))
    sql.exec('ALTER TABLE turns ADD COLUMN images INTEGER NOT NULL DEFAULT 0')
  sql.exec('CREATE INDEX IF NOT EXISTS guest_posts ON turns(guestId)')
  sql.exec('CREATE INDEX IF NOT EXISTS waiting ON turns(status,id)')
  initDecisions(sql)
  sql.exec(
    'CREATE TABLE IF NOT EXISTS artwork(turn INTEGER, slot INTEGER, png BLOB NOT NULL, PRIMARY KEY(turn,slot))',
  )
  sql.exec('CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY, n INTEGER, until_ms INTEGER)')
}

// A repeated long paste can occupy the entire prompt budget. Keep the
// existing messages, allow retries after failures and leave short chat alone.
export function repeatedPaste(prompt, turns) {
  if (prompt.length < 512) return false
  const matches = turns.filter((t) => t.prompt === prompt && t.status !== 'failed')
  return (
    matches.some((t) => t.status === 'queued' || t.status === 'submitted') || matches.length >= 2
  )
}

export function enqueue(sql, prompt, key, cursor, now = Date.now(), guestId = null) {
  if (hasSlur(prompt)) return { status: 422, error: 'Please remove slurs before sending.' }
  sql.exec('DELETE FROM limits WHERE until_ms <= ?', now)
  const rules = [
    ['minute', 20, 60000],
    [key, 2, 60000],
  ]
  for (const [k, max, ttl] of rules) {
    const entry = sql.exec('SELECT n,until_ms FROM limits WHERE k=?', k).toArray()[0]
    if (entry && entry.n >= max) {
      const who = k === 'minute' ? 'Room minute' : 'Your network’s minute'
      const seconds = Math.ceil((entry.until_ms - now) / 1000)
      return {
        status: 429,
        error:
          who +
          ' limit reached. Try again in ' +
          (seconds >= 60 ? Math.ceil(seconds / 60) + ' min' : seconds + ' s') +
          '.',
      }
    }
  }
  const pending = sql
    .exec("SELECT COUNT(*) AS n FROM turns WHERE status IN ('queued','submitted')")
    .toArray()[0].n
  if (pending >= 20) return { status: 429, error: 'The queue is full. Please try again later.' }
  for (const [k, , ttl] of rules)
    sql.exec('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1', k, now + ttl)
  const id = sql
    .exec(
      "INSERT INTO turns(ts,prompt,reply,status,guestId) VALUES(?,?,'','queued',?) RETURNING id",
      now,
      prompt,
      guestId,
    )
    .toArray()[0].id
  return { status: 202, id, online: true, ...historyPage(sql, cursor) }
}

export function takeNext(sql) {
  // An interrupted request may have had side effects. Never replay it.
  sql.exec("UPDATE turns SET status='failed' WHERE status='submitted'")
  // Rows accepted by a previous release stay on disk. Keep them out of inference.
  for (const row of sql.exec("SELECT id,prompt FROM turns WHERE status='queued'").toArray()) {
    if (hasSlur(row.prompt)) sql.exec("UPDATE turns SET status='hidden' WHERE id=?", row.id)
  }
  const waiting = sql
    .exec("SELECT id,prompt,guestId FROM turns WHERE status='queued' ORDER BY id LIMIT 8")
    .toArray()
  if (!waiting.length) return null
  const ids = []
  let prompt = ''
  for (const turn of waiting) {
    if (prompt.length >= 512 && turn.prompt === prompt && turn.guestId === waiting[0].guestId) {
      ids.push(turn.id)
      continue
    }
    const candidate = ids.length
      ? 'Answer these consecutive public chat messages together, in order. Different guests may be speaking.\n' +
        JSON.stringify(
          waiting
            .slice(0, ids.length + 1)
            .map((row) => (row.guestId ? { guest: row.guestId, message: row.prompt } : row.prompt)),
        )
      : turn.prompt
    if (candidate.length > MAX_PROMPT) break
    prompt = candidate
    ids.push(turn.id)
  }
  const previous = sql
    .exec(
      "SELECT prompt,reply,guestId FROM turns WHERE status IN ('done','grouped') AND id<? ORDER BY id DESC LIMIT 32",
      ids[0],
    )
    .toArray()
    .reverse()
  for (const id of ids) sql.exec("UPDATE turns SET status='submitted' WHERE id=?", id)
  return { id: ids.at(-1), ids, prompt, speaker: prompt === waiting[0].prompt ? waiting[0].guestId : null, history: recent(contextTurns(previous)) }
}

export function complete(sql, id, result, ids = [id]) {
  const reply = replyText(result.reply)
  const images = (result.images ?? [])
    .slice(0, 2)
    .filter((b) => b instanceof Uint8Array && b.length > 0 && b.length <= 524288)
  if (!reply && !images.length) throw Error('No response')
  for (const earlier of ids.slice(0, -1))
    sql.exec("UPDATE turns SET status='grouped' WHERE id=?", earlier)
  for (const [slot, data] of images.entries())
    sql.exec('INSERT INTO artwork VALUES(?,?,?)', id, slot, data)
  sql.exec("UPDATE turns SET reply=?,status='done',images=?,interrupted=?,calls=? WHERE id=?", reply, images.length, Number(result.interrupted === true), JSON.stringify(publicCalls(result.calls, true)), id)
}

const WATCHDOG_MS = 130000

// The first guest starts the window. Later arrivals cannot postpone that window
// or replace the watchdog for work that has already reached the runner.
export async function wakePending(storage, delay = 750) {
  const pending = storage.sql
    .exec("SELECT status FROM turns WHERE status IN ('queued','submitted') ORDER BY id LIMIT 1")
    .toArray()[0]
  if (!pending) {
    const next = nextDecision(storage.sql)
    if (next && await storage.getAlarm() === null) await storage.setAlarm(Math.max(Date.now(), next.due))
    return
  }
  const alarm = await storage.getAlarm()
  const when = Date.now() + delay
  if (alarm === null || delay === 0 || (pending.status === 'queued' && alarm > when)) {
    await storage.setAlarm(when)
  }
}

export async function dispatchBatch(storage, runner) {
  const { sql } = storage
  // Arm before claiming work so an alarm-write error leaves the prompts queued.
  await storage.setAlarm(Date.now() + WATCHDOG_MS)
  // A cold or restarting container should not consume the backlog.
  const waitForRunner = () => storage.setAlarm(Date.now() + 5000)
  if (runner?.ready) {
    let ready = false
    try { ready = await runner.ready() } catch {}
    if (!ready) return waitForRunner()
  }
  // Recover an interrupted chat first, even if a decision is due.
  const interrupted = sql.exec("SELECT 1 FROM turns WHERE status='submitted' LIMIT 1").toArray().length
  const decision = interrupted ? null : storage.transactionSync(() => claimDecision(sql))
  if (decision?.posts.length) {
    let result
    try {
      result = await runner.decide(decision.posts, decision.reported)
    } catch {
      result = {}
    }
    if (result.notStarted) {
      storage.transactionSync(() => restoreDecision(sql, decision))
      return waitForRunner()
    }
    storage.transactionSync(() => recordDecision(sql, result))
  }
  const task = decision?.posts.length ? null : storage.transactionSync(() => takeNext(sql))
  if (task) {
    try {
      const result = await runner.turn(task.prompt, task.history, { turnId: task.id, speaker: task.speaker })
      if (result.notStarted) {
        storage.transactionSync(() => {
          for (const id of task.ids) sql.exec("UPDATE turns SET status='queued' WHERE id=?", id)
        })
        return waitForRunner()
      }
      storage.transactionSync(() => {
        complete(sql, task.id, { ...result, calls: applyActions(sql, result) }, task.ids)
      })
    } catch {
      storage.transactionSync(() => {
        for (const id of task.ids) sql.exec("UPDATE turns SET status='failed' WHERE id=?", id)
      })
    }
  }
  if (sql.exec("SELECT id FROM turns WHERE status='queued' LIMIT 1").toArray().length)
    await storage.setAlarm(Date.now())
  else {
    const next = nextDecision(sql)
    if (next) await storage.setAlarm(Math.max(Date.now(), next.due))
    else await storage.deleteAlarm()
  }
}
