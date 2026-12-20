import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initRoom, enqueue, takeNext, complete } from '../queue.js'
import { historyPage } from '../history.js'
import { pngBytes, snapshot } from '../runner/artifacts.js'

function db(t) {
  const database = new DatabaseSync(':memory:')
  t.after(() => database.close())
  database.exec(
    "CREATE TABLE turns(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER,prompt TEXT,reply TEXT); INSERT INTO turns VALUES(1,1,'Hi','Welcome')",
  )
  const sql = {
    exec(query, ...args) {
      const rows = database.prepare(query).all(...args)
      return { toArray: () => rows }
    },
  }
  initRoom(sql)
  initRoom(sql)
  return sql
}
test('accepted prompts are visible immediately and tasks finish in FIFO order', (t) => {
  const sql = db(t)
  const initial = enqueue(sql, 'first', 'a', {}, 1)
  assert.equal(initial.status, 202)
  assert.equal(initial.turns[0].status, 'done')
  assert.equal(initial.turns[1].status, 'queued')
  assert.equal(initial.turns[1].reply, '')
  const job = takeNext(sql)
  assert.deepEqual(job.history, [{ prompt: 'Hi', reply: 'Welcome' }])
  const next = enqueue(sql, 'second', 'b', { after: 1 }, 2)
  assert.deepEqual(
    next.turns.map((t) => t.status),
    ['submitted', 'queued'],
  )
  complete(sql, job.id, { reply: 'one', images: [new Uint8Array([1, 2])] })
  assert.equal(historyPage(sql).turns[1].images, 1)
  const second = takeNext(sql)
  assert.deepEqual(second.history.at(-1), { prompt: 'first', reply: 'one' })
  assert.equal(second.prompt, 'second')
  assert.equal(takeNext(sql), null)
  assert.equal(historyPage(sql).turns.at(-1).status, 'failed')
})
test('20 global attempts per minute, two per visitor, bounded queue', (t) => {
  const sql = db(t)
  for (let i = 0; i < 20; i++)
    assert.equal(enqueue(sql, 'test', 'visitor' + Math.floor(i / 2), {}, 1).status, 202)
  assert.equal(enqueue(sql, 'test', 'other', {}, 3).status, 429)
  assert.equal(enqueue(sql, 'test', 'other', {}, 61000).status, 429)
  const first = takeNext(sql)
  complete(sql, first.id, { reply: 'done' })
  assert.equal(enqueue(sql, 'test', 'other', {}, 61001).status, 202)
})
test('reject active formats, oversized and invalid payloads and checkpoint paths', () => {
  assert.equal(pngBytes(btoa('<svg/>')), null)
  assert.equal(pngBytes('A'.repeat(700001)), null)
  assert.equal(snapshot([{ name: '../outside', data: 'eA==' }]), null)
  assert.equal(snapshot([{ name: '.bob', data: '' }]), null)
  assert.deepEqual(snapshot([{ name: 'example.txt', data: 'eA==', junk: 3 }]), [
    { name: 'example.txt', data: 'eA==' },
  ])
})
