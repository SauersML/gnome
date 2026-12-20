import { visible, recent, MAX_REPLY } from './room.js'
import { historyPage } from './history.js'

export function initRoom(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, prompt TEXT, reply TEXT)',
  )
  const cols = sql
    .exec('PRAGMA table_info(turns)')
    .toArray()
    .map((c) => c.name)
  if (!cols.includes('status'))
    sql.exec("ALTER TABLE turns ADD COLUMN status TEXT NOT NULL DEFAULT 'done'")
  if (!cols.includes('images'))
    sql.exec('ALTER TABLE turns ADD COLUMN images INTEGER NOT NULL DEFAULT 0')
  sql.exec('CREATE INDEX IF NOT EXISTS waiting ON turns(status,id)')
  sql.exec(
    'CREATE TABLE IF NOT EXISTS artwork(turn INTEGER, slot INTEGER, png BLOB NOT NULL, PRIMARY KEY(turn,slot))',
  )
  sql.exec('CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY, n INTEGER, until_ms INTEGER)')
}

export function enqueue(sql, prompt, key, cursor, now = Date.now()) {
  sql.exec('DELETE FROM limits WHERE until_ms <= ?', now)
  const rules = [
    ['day', 100, 86400000],
    ['minute', 20, 60000],
    [key, 2, 60000],
  ]
  for (const [k, max] of rules) {
    const entry = sql.exec('SELECT n,until_ms FROM limits WHERE k=?', k).toArray()[0]
    if (entry && entry.n >= max) {
      const who =
        k === 'day' ? 'Room daily' : k === 'minute' ? 'Room minute' : 'Your network’s minute'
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
      "INSERT INTO turns(ts,prompt,reply,status) VALUES(?,?,'','queued') RETURNING id",
      now,
      prompt,
    )
    .toArray()[0].id
  return { status: 202, id, online: true, ...historyPage(sql, cursor) }
}

export function takeNext(sql) {
  // An interrupted request may have had side effects. Never replay it.
  sql.exec("UPDATE turns SET status='failed' WHERE status='submitted'")
  const next = sql
    .exec("SELECT id,prompt FROM turns WHERE status='queued' ORDER BY id LIMIT 1")
    .toArray()[0]
  if (!next) return null
  const previous = sql
    .exec(
      "SELECT prompt,reply FROM turns WHERE status='done' AND id<? ORDER BY id DESC LIMIT 32",
      next.id,
    )
    .toArray()
    .reverse()
  sql.exec("UPDATE turns SET status='submitted' WHERE id=?", next.id)
  return { ...next, history: recent(previous) }
}

export function complete(sql, id, result) {
  const reply = visible(result.reply, MAX_REPLY)
  const images = (result.images ?? [])
    .slice(0, 2)
    .filter((b) => b instanceof Uint8Array && b.length > 0 && b.length <= 524288)
  if (!reply && !images.length) throw Error('No response')
  for (const [slot, data] of images.entries())
    sql.exec('INSERT INTO artwork VALUES(?,?,?)', id, slot, data)
  sql.exec("UPDATE turns SET reply=?,status='done',images=? WHERE id=?", reply, images.length, id)
}
