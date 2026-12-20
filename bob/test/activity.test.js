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
  new Script([source('recovery'),source('calls'),source('files'),source('start').replace('// HOME_BRIDGE',()=>bridge)].join('\n'))
  new Script(source('house'))
})

test('shell tool emits any guest ID in its turn directory', t => {
  const home = mkdtempSync(join(tmpdir(), 'bob-action-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  mkdirSync(join(home,'actions'))
  const command = join(home, 'ban_ip')
  writeFileSync(command, source('ban'))
  const run = id => spawnSync(process.execPath, [command,id],
    {env:{HOME:home}}).status
  assert.equal(run('ABCDEF12'),0)
  assert.equal(run('../1234AABB'),1)
  assert.equal(run('1234AABB'),0)
  assert.deepEqual(readdirSync(join(home,'actions')).sort(),['1234AABB','ABCDEF12'])
})

const recover=runInNewContext(source('recovery')+'\nrecoverReply')
test('retry empty chat once without repeating any side effects',async()=>{
  for(const mode of ['empty','error','tools','files']){
    const state={text:''}
    const result=await recover(async i=>{
      if(i)state.text='recovered'
      else if(mode==='error')throw Error('stopped')
      else if(mode==='tools')state.usedTool=true
    },state,()=>mode==='files')
    const safe=mode==='empty'||mode==='error'
    assert.equal(state.attempts,safe?2:1)
    assert.equal(result,safe?'recovered':'')
  }
})
test('partial and oversized answers remain readable without running again',async()=>{
  const partial={text:'hello'}
  assert.equal(await recover(async()=>{throw Error()},partial,()=>false),'hello')
  assert.equal(partial.interrupted,true)
  assert.equal(partial.attempts,1)
  const long=await recover(async()=>{}, {text:'x'.repeat(25000)},()=>false)
  assert.equal(long,'x'.repeat(25000))
})
test('public tool output keeps useful text, hides common secrets and limits size',()=>{
  const call=output=>publicCalls([{kind:'execute',status:'completed',output}],true,'private-alias')[0].output
  assert.equal(call('42\n'),'42')
  assert.equal(call('token=1234'),'[Sensitive output hidden]')
  assert.equal(call('private-alias'),undefined)
  assert.equal(call('response from 192.0.2.4'),'response from [address]')
  assert.ok(call('abc '.repeat(5000)).length<=1800)
  assert.equal(publicCalls([{kind:'think',output:'private'}])[0].output,undefined)
  const log=runInNewContext(source('calls')+'\ncallLog()')
  log.update({sessionUpdate:'tool_call',toolCallId:'one',kind:'execute'})
  log.update({sessionUpdate:'tool_call_update',toolCallId:'one',status:'completed',content:[
    {type:'content',content:{type:'text',text:'42'}}]})
  assert.equal(log.list()[0].output,'42')
})

test('named ban tool validates guest IDs and records only a turn-local request', t => {
  const home = mkdtempSync(join(tmpdir(), 'bob-local-mcp-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  mkdirSync(join(home,'actions'))
  const command = join(home, 'ban_ip')
  writeFileSync(command, source('ban'))
  const call = (guest_id, name = 'ban_ip') => ({
    method:'tools/call',params:{name,arguments:{guest_id}},
  })
  const input = [
    {method:'initialize',params:{protocolVersion:'2025-06-18'}},
    {method:'tools/list'},call('abcd1234'),call('#ABCD1234'),
    call('../abcd1234'),call('ABCD4567','execute_command'),call('12345678; echo fail'),
  ].map((body,id)=>JSON.stringify({jsonrpc:'2.0',id,...body})).join('\n')+'\n'
  const output = spawnSync(process.execPath,[command,'--stdio'],{input,env:{HOME:home},encoding:'utf8'})
  assert.equal(output.status,0)
  const lines = output.stdout.trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(lines[0].result.protocolVersion,'2025-06-18')
  assert.deepEqual(lines[1].result.tools.map(t=>t.name),['ban_ip'])
  assert.match(lines[2].result.content[0].text,/ABCD1234/)
  assert.match(lines[3].result.content[0].text,/ABCD1234/)
  assert.equal(lines[4].result.isError,true)
  assert.ok(lines[5].error)
  assert.equal(lines[6].result.isError,true)
  assert.deepEqual(readdirSync(join(home,'actions')),['ABCD1234'])
})
