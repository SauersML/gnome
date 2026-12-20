import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  repeatedPaste,
  initRoom,
  enqueue,
  takeNext,
  complete,
  wakePending,
  dispatchBatch,
} from '../queue.js'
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

test('one batch preserves every guest message and stores a single reply', (t) => {
  const sql = db(t)
  for (const message of ['hello', 'can you show me a picture of a flower?', 'hi'])
    enqueue(sql, message, message, {}, 1)
  const task = takeNext(sql)
  assert.deepEqual(task.ids, [2, 3, 4])
  assert.deepEqual(JSON.parse(task.prompt.split('\n')[1]), [
    'hello',
    'can you show me a picture of a flower?',
    'hi',
  ])
  enqueue(sql, 'later', 'more', {}, 2)
  complete(sql, task.id, { reply: 'Here', images: [new Uint8Array([1])] }, task.ids)
  const rows = historyPage(sql).turns
  assert.deepEqual(
    rows.map((t) => t.status),
    ['done', 'grouped', 'grouped', 'done', 'queued'],
  )
  assert.deepEqual(
    rows.map((t) => t.images),
    [0, 0, 0, 1, 0],
  )
  const later = takeNext(sql)
  assert.equal(later.prompt, 'later')
  assert.deepEqual(
    later.history.map((t) => t.prompt),
    rows.slice(0, 4).map((t) => t.prompt),
  )
})

test('batch limits never truncate a message or skip a long prompt', (t) => {
  const sql = db(t)
  const long = 'a'.repeat(1600)
  for (const text of ['a', long, 'b']) enqueue(sql, text, text, {}, 1)
  for (const text of ['a', long, 'b']) {
    const task = takeNext(sql)
    assert.equal(task.prompt, text)
    complete(sql, task.id, { reply: 'ok' }, task.ids)
  }
})

function clockedStorage(t) {
  let alarm = null
  return {
    sql: db(t),
    transactionSync: (run) => run(),
    getAlarm: async () => alarm,
    setAlarm: async (at) => {
      alarm = at
    },
    deleteAlarm: async () => {
      alarm = null
    },
  }
}

test('bursts share one timer and more guests arriving during dispatch get a fresh wake', async (t) => {
  const storage = clockedStorage(t)
  const { sql } = storage
  for (let i = 0; i < 9; i++) {
    enqueue(sql, String(i), 'visitor' + i, {}, 1)
    const previous = await storage.getAlarm()
    await wakePending(storage)
    if (previous !== null) assert.equal(await storage.getAlarm(), previous)
  }
  const calls = []
  const runner = {
    async turn(prompt) {
      calls.push(JSON.parse(prompt.split('\n')[1]))
      if (calls.length === 1) {
        const guard = await storage.getAlarm()
        enqueue(sql, 'arrived during processing', 'extra', {}, 2)
        await wakePending(storage)
        assert.equal(await storage.getAlarm(), guard)
      }
      return { reply: 'ok' }
    },
  }
  await dispatchBatch(storage, runner)
  assert.ok((await storage.getAlarm()) <= Date.now())
  await dispatchBatch(storage, runner)
  assert.deepEqual(calls, [
    ['0', '1', '2', '3', '4', '5', '6', '7'],
    ['8', 'arrived during processing'],
  ])
  assert.equal(await storage.getAlarm(), null)
  assert.equal(historyPage(sql).turns.filter((t) => t.reply === 'ok').length, 2)
})

test('a missing alarm is repaired and interrupted submissions never run twice', async (t) => {
  const storage = clockedStorage(t)
  const { sql } = storage
  enqueue(sql, 'first', 'first', {}, 1)
  enqueue(sql, 'second', 'second', {}, 1)
  takeNext(sql)
  enqueue(sql, 'third', 'third', {}, 1)
  await wakePending(storage, 0)
  assert.ok(Number.isFinite(await storage.getAlarm()))
  const calls = []
  await dispatchBatch(storage, {
    turn: async (prompt) => {
      calls.push(prompt)
      return { reply: 'new' }
    },
  })
  assert.deepEqual(calls, ['third'])
  const turns = historyPage(sql).turns
  assert.deepEqual(
    turns.map((t) => t.status),
    ['done', 'failed', 'failed', 'done'],
  )
  assert.deepEqual(
    turns.map((t) => t.prompt),
    ['Hi', 'first', 'second', 'third'],
  )
  assert.equal(await storage.getAlarm(), null)
})

test('failure to arm the watchdog leaves the whole batch available', async (t) => {
  const storage = clockedStorage(t)
  enqueue(storage.sql, 'test', 'first', {}, 1)
  storage.setAlarm = async () => {
    throw Error('write failed')
  }
  await assert.rejects(dispatchBatch(storage, {}), /write failed/)
  assert.equal(historyPage(storage.sql).turns.at(-1).status, 'queued')
})

test('there is no daily cap, including rooms with a full legacy day counter', t => {
  const sql=db(t)
  sql.exec("INSERT INTO limits VALUES('day',100,86400001)")
  for(let i=0;i<105;i++){
    assert.equal(enqueue(sql,'hello','x',{},i*61000+1).status,202)
    complete(sql,takeNext(sql).id,{reply:'ok'})
  }
})

test('identical long pastes share one answer without hiding any guest', (t) => {
  const sql = db(t)
  const paste = 'a'.repeat(1566)
  enqueue(sql, paste, 'x', {}, 1)
  assert.equal(repeatedPaste(paste, historyPage(sql).turns), true)
  enqueue(sql, paste, 'y', {}, 2)
  enqueue(sql, 'hey', 'z', {}, 3)
  const task = takeNext(sql)
  assert.equal(task.prompt, paste)
  assert.deepEqual(task.ids, [2, 3])
  complete(sql, task.id, { reply: 'ok' }, task.ids)
  const turns = historyPage(sql).turns
  assert.deepEqual(
    turns.map((t) => t.prompt),
    ['Hi', paste, paste, 'hey'],
  )
  assert.equal(repeatedPaste(paste, turns), true)
  assert.equal(repeatedPaste('hey', turns), false)
  assert.equal(repeatedPaste(paste, [{ prompt: paste, status: 'failed' }]), false)
})

test('blocked messages never reach inference or consume a rate reservation', (t) => {
  const sql = db(t)
  const paste = 'n1gg3r'
  assert.equal(enqueue(sql, paste, 'z', {}, 1).status, 422)
  assert.equal(sql.exec('SELECT * FROM limits').toArray().length, 0)
  sql.exec(
    "INSERT INTO turns(ts,prompt,reply,status) VALUES(?,?,?,'done'),(?,?,?,'queued')",
    1,
    paste,
    'old reply',
    2,
    paste,
    '',
  )
  assert.equal(enqueue(sql, 'what the hell', 'z', {}, 3).status, 202)
  const task = takeNext(sql)
  assert.equal(task.prompt, 'what the hell')
  assert.deepEqual(task.history, [
    { prompt: 'Hi', reply: 'Welcome' },
    { prompt: '[Guest message hidden]', reply: 'old reply' },
  ])
  assert.equal(historyPage(sql).turns.length, 4)
})
