import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runInNewContext, Script } from 'node:vm'
import { attachActivity, publicCalls } from '../activity.js'
const source = name => readFileSync(new URL('../runner/'+name+'.txt', import.meta.url),'utf8')

test('bounded ACP updates expose no raw tool data and cannot jump batches', () => {
  const log = runInNewContext(source('calls')+'\ncallLog()')
  const secret = 'do not publish'
  const evt={sessionUpdate:'tool_call',kind:'execute',status:'in_progress',toolCallId:secret,title:secret,rawInput:secret}
  log.update(evt)
  log.update({...evt,sessionUpdate:'tool_call_update',status:'completed',content:secret})
  log.update({...evt,toolCallId:'two',kind:secret,status:secret})
  log.drawing()
  const data={id:3,calls:JSON.parse(JSON.stringify(log.list()))}
  assert.equal(JSON.stringify(data).includes(secret),false)
  const turns=[{id:2,status:'submitted'},{id:3,status:'submitted'}]
  attachActivity(turns,data)
  assert.equal(turns[0].calls,undefined)
  assert.deepEqual(turns[1].calls,[{kind:'execute',status:'completed'},{kind:'other',status:'called'},{kind:'draw',status:'completed'}])
  assert.equal(publicCalls(Array(100).fill(evt)).length,32)
  assert.equal(publicCalls([evt],true)[0].status,'called')
})

test('single home runner script compiles and has one home launch', () => {
  const bridge = source('home-bridge')
  assert.equal(bridge.match(/= launchHome\(/g).length, 1)
  new Script([source('calls'),source('files'),source('start').replace('// HOME_BRIDGE',()=>bridge)].join('\n'))
  new Script(source('house'))
})

test('shell tool emits only an eligible guest ID in its turn directory', t => {
  const home = mkdtempSync(join(tmpdir(), 'bob-action-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  mkdirSync(join(home,'actions'))
  const command = join(home, 'ban_ip')
  writeFileSync(command, source('ban'))
  const run = id => spawnSync(process.execPath, [command,id],
    {env:{HOME:home,BOB_ELIGIBLE:'1234AABB'}}).status
  assert.equal(run('ABCDEF12'),1)
  assert.equal(run('../1234AABB'),1)
  assert.equal(run('1234AABB'),0)
  assert.deepEqual(readdirSync(join(home,'actions')),['1234AABB'])
})
