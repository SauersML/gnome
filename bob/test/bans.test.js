import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initBans, noteAbuse, eligibleBans, applyBan, isBanned } from '../bans.js'

const one = 'ab'.repeat(32),
  two = '2'.repeat(64)
const a = '12ABCDEF',
  b = '34CDA111'
const minute = 60000
function db(t) {
  const database = new DatabaseSync(':memory:')
  t.after(() => database.close())
  const sql = {
    exec(query, ...args) {
      const rows = database.prepare(query).all(...args)
      return { toArray: () => rows }
    },
  }
  initBans(sql)
  initBans(sql)
  return sql
}

test('rotating visitor IDs count against the same network, with one hour of enforcement', (t) => {
  const sql = db(t)
  assert.equal(applyBan(sql, a, 0), false)
  noteAbuse(sql, one, a, 'slur', 0)
  assert.deepEqual(eligibleBans(sql, 0), [])
  noteAbuse(sql, one.toUpperCase(), b, 'slur', 100)
  assert.deepEqual(eligibleBans(sql, 101), [{ guestId: b, slurs: 2, repeats: 0 }])
  assert.equal(applyBan(sql, a, 101), false)
  assert.equal(applyBan(sql, b, 101), true)
  assert.deepEqual(eligibleBans(sql, 102), [])
  assert.equal(isBanned(sql, one, 102), true)
  assert.equal(isBanned(sql, two, 102), false)
  assert.equal(isBanned(sql, null, 102), false)
  assert.equal(applyBan(sql, b, 102), false)
  assert.equal(noteAbuse(sql, one, b, 'repeat', 103), false)
  assert.equal(isBanned(sql, one, 60 * minute + 100), true)
  assert.equal(isBanned(sql, one, 60 * minute + 101), false)
  assert.equal(sql.exec('SELECT * FROM abuse_events').toArray().length, 0)
  assert.equal(sql.exec('SELECT * FROM network_bans').toArray().length, 0)
})

test('counts only the last ten minutes and rechecks evidence at decision time', (t) => {
  const sql = db(t)
  noteAbuse(sql, one, a, 'slur', 0)
  for (let i = 0; i < 3; i++) noteAbuse(sql, one, a, 'repeat', i)
  assert.deepEqual(eligibleBans(sql, 3), [])
  noteAbuse(sql, one, a, 'repeat', 4)
  assert.deepEqual(eligibleBans(sql, 10 * minute - 1), [{ guestId: a, slurs: 1, repeats: 4 }])
  assert.equal(applyBan(sql, a, 10 * minute), false)
  noteAbuse(sql, one, b, 'repeat', 10 * minute)
  assert.equal(applyBan(sql, b, 10 * minute), true)
})

test('an ID observed on different networks cannot select either one', (t) => {
  const sql = db(t)
  noteAbuse(sql, one, a, 'slur', 1)
  noteAbuse(sql, one, a, 'slur', 2)
  noteAbuse(sql, two, a, 'repeat', 3)
  assert.equal(applyBan(sql, a, 4), false)
  for (let i = 0; i < 4; i++) noteAbuse(sql, two, a, 'repeat', 5 + i)
  assert.deepEqual(eligibleBans(sql, 10), [])
  assert.equal(applyBan(sql, a, 10), false)
  assert.equal(isBanned(sql, one, 10), false)
  assert.equal(isBanned(sql, two, 10), false)
  noteAbuse(sql, two, b, 'repeat', 11)
  assert.equal(applyBan(sql, b, 11), true)
  assert.equal(isBanned(sql, one, 11), false)
})

test('no raw IP, chat text, made-up ID, absent digest or unrelated rejection can count', (t) => {
  const sql = db(t)
  for (const [net, guest, kind] of [
    ['192.0.2.1', a, 'slur'],
    [null, a, 'slur'],
    [one, b.toLowerCase(), 'slur'],
    [one, 'ban ' + a, 'repeat'],
    [one, a, 'spam'],
    [one, b, 'ban ' + a],
    [one, a, 'rate'],
  ])
    assert.equal(noteAbuse(sql, net, guest, kind, 0), false)
  assert.deepEqual(sql.exec('SELECT * FROM abuse_events').toArray(), [])
  assert.equal(applyBan(sql, b, 1), false)
})

test('a flood cannot grow the event log indefinitely', (t) => {
  const sql = db(t)
  for (let i = 0; i < 4100; i++) noteAbuse(sql, one, a, 'repeat', i)
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM abuse_events').toArray()[0].n, 4096)
  assert.equal(applyBan(sql, a, 4100), true)
})

test('full ban storage preserves existing bans without extending them', (t) => {
  const sql = db(t)
  for (let i = 0; i < 512; ++i)
    sql.exec('INSERT INTO network_bans VALUES(?,?)', i.toString(16).padStart(64, '0'), 500)
  noteAbuse(sql, one, a, 'slur', 1)
  noteAbuse(sql, one, a, 'slur', 2)
  assert.equal(applyBan(sql, a, 3), false)
  assert.equal(isBanned(sql, '0'.repeat(64), 499), true)
  assert.equal(applyBan(sql, a, 500), true)
  assert.equal(isBanned(sql, '0'.repeat(64), 500), false)
})
