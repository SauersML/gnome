import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initRoom } from '../queue.js'
import { rememberGuest, applyBan, isBanned } from '../bans.js'
const one='ab'.repeat(32),two='cd'.repeat(32),id='AA0123EF'
function db(t) {
  const database = new DatabaseSync(':memory:')
  t.after(() => database.close())
  const sql = {
    exec(query, ...args) {
      const rows = database.prepare(query).all(...args)
      return { toArray: () => rows }
    },
  }
  initRoom(sql)
  return sql
}
test('any ordinary guest ID resolves to its latest posting network for one hour', t=>{
  const sql=db(t)
  rememberGuest(sql,one,id,1)
  rememberGuest(sql,two,id,2)
  assert.equal(applyBan(sql,id,3),true)
  assert.equal(isBanned(sql,one,4),false)
  assert.equal(isBanned(sql,two,4),true)
  assert.equal(isBanned(sql,two,3600003,id),false)
})
test('pre-migration guest can be banned before network is known', t=>{
  const sql=db(t)
  sql.exec("INSERT INTO turns(guestId,prompt,reply) VALUES(?, 'hi', 'hello')",id)
  assert.equal(applyBan(sql,id,1),true)
  assert.equal(isBanned(sql,one,1000,id),true)
  assert.equal(isBanned(sql,one,2000),true)
  assert.equal(isBanned(sql,one,3600001,id),false)
})
test('invented IDs and raw addresses cannot be used as guest labels',t=>{
  const sql=db(t)
  for(const value of ['192.0.2.1',id,'../'+id,null,one])assert.equal(applyBan(sql,value),false)
})
test('guest-to-address mapping ages out and never stores a raw IP',t=>{
  const sql=db(t)
  rememberGuest(sql,'192.0.2.1',id,1)
  assert.equal(sql.exec('SELECT * FROM guest_network').toArray().length,0)
  rememberGuest(sql,one,id,2)
  isBanned(sql,one,8*86400000)
  assert.equal(sql.exec('SELECT * FROM guest_network').toArray().length,0)
})
