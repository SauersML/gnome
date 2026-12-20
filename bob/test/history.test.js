import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cursorFor, historyPage } from '../history.js'

test('archive reaches the first message even during new arrivals', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(
    'CREATE TABLE turns(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, prompt TEXT, reply TEXT, status TEXT, images INTEGER, guestId TEXT, calls TEXT, interrupted INTEGER)',
  )
  const sql = { exec: (query, ...params) => ({ toArray: () => db.prepare(query).all(...params) }) }
  const insert = db.prepare("INSERT INTO turns(ts,prompt,reply) VALUES(123,'hi','hello')")
  assert.deepEqual(historyPage(sql), { turns: [], hasOlder: false })
  for (let i = 0; i < 96; i++) insert.run()
  let page = historyPage(sql)
  assert.equal(page.turns.length, 32)
  assert.equal(page.turns[0].id, 65)
  assert.ok(!('ts' in page.turns[0]))
  let ids = page.turns.map((t) => t.id)
  for (let i = 0; i < 37; i++) insert.run()
  while (page.hasOlder) {
    page = historyPage(sql, { before: ids[0] })
    ids = page.turns.map((t) => t.id).concat(ids)
  }
  assert.deepEqual(
    ids,
    Array.from({ length: 96 }, (_, i) => i + 1),
  )
  do {
    page = historyPage(sql, { after: ids.at(-1) })
    ids.push(...page.turns.map((t) => t.id))
  } while (page.hasNewer)
  assert.deepEqual(
    ids,
    Array.from({ length: 133 }, (_, i) => i + 1),
  )
  assert.deepEqual(historyPage(sql, { after: 133 }), { turns: [], hasNewer: false })
})

test('cursors must specify one positive integer ID and direction', () => {
  const parse = (query, method = 'GET') =>
    cursorFor(new URL('https://gnome.science/bob/room?' + query), method)
  assert.deepEqual(parse(''), {})
  assert.deepEqual(parse('before=3'), { before: 3 })
  assert.deepEqual(parse('after=32', 'POST'), { after: 32 })
  assert.equal(parse('before=2', 'POST'), null)
  for (const q of [
    'before=0',
    'after=x',
    'before=1&after=3',
    'after=1&after=2',
    'before=9007199254740992',
  ])
    assert.equal(parse(q), null)
})
