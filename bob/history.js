import { storedCalls } from './activity.js'

// A page bounds transfer size only. There is no age or row limit on storage.
const pageSize = 32

export function cursorFor(url, method) {
  const before = url.searchParams.getAll('before')
  const after = url.searchParams.getAll('after')
  if (!before.length && !after.length) return {}
  if (before.length + after.length !== 1 || (before.length && method !== 'GET')) return null
  const value = before[0] ?? after[0]
  if (after[0] === '0') return { after: 0 }
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) return null
  return before.length ? { before: Number(value) } : { after: Number(value) }
}

export function historyPage(sql, { before, after } = {}) {
  // Stable IDs avoid page shifts when a new exchange arrives during a read.
  const rows =
    after !== undefined
      ? sql.exec(
          'SELECT id,prompt,reply,status,images,guestId,calls,interrupted FROM turns WHERE id > ? ORDER BY id ASC LIMIT ?',
          after,
          pageSize + 1,
        )
      : sql.exec(
          'SELECT id,prompt,reply,status,images,guestId,calls,interrupted FROM turns WHERE id < ? ORDER BY id DESC LIMIT ?',
          before ?? Number.MAX_SAFE_INTEGER,
          pageSize + 1,
        )
  const turns = rows.toArray()
  const more = turns.length > pageSize
  if (more) turns.pop()
  for (const turn of turns) turn.calls = storedCalls(turn.calls)
  if (after !== undefined) return { turns, hasNewer: more }
  return { turns: turns.reverse(), hasOlder: more }
}
