import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { gzipSync, gunzipSync } from 'node:zlib'

const source = readFileSync(new URL('../runner/house.txt', import.meta.url), 'utf8')
const require = createRequire(import.meta.url)
const tick = () => new Promise((resolve) => setImmediate(resolve))

// Exercise the real IPC and HTTP handlers with no network, executable or credentials.
function simulate(t) {
  let serve, restored
  const children = []
  const outbound = []
  const proc = Object.assign(new EventEmitter(), {
    send: (msg) => outbound.push(JSON.parse(JSON.stringify(msg))),
    cwd: () => '/isolated',
    umask() {},
  })
  const mock = {
    'node:child_process': {
      spawn(path, args, options) {
        const child = Object.assign(new EventEmitter(), {
          path,
          args,
          options,
          stderr: new EventEmitter(),
          kill() {},
        })
        children.push(child)
        return child
      },
    },
    'node:http': {
      createServer(handler) {
        serve = handler
        return {
          listen: (_, host, cb) => {
            assert.equal(host, '127.0.0.1')
            cb()
          },
          address: () => ({ port: 9090 }),
        }
      },
    },
    'node:fs': {
      existsSync: (path) => path.endsWith('/ipc.sock'),
      mkdirSync() {},
      writeFileSync(path, value) {
        if (path.endsWith('/history.log')) restored = value
      },
      statSync: () => ({ size: 8 }),
      readFileSync: () => Buffer.from('new data'),
    },
  }
  runInNewContext(source, {
    require: (name) => mock[name] ?? require(name),
    process: proc,
    Buffer,
    setTimeout,
    clearTimeout,
  })
  const send = (msg) => proc.emit('message', msg)
  t.after(() => {
    for (const id of [1, 2]) send({ type: 'cancel', id })
  })
  async function request(messages, stream, auth) {
    const req = {
      headers: {
        authorization: auth ?? 'Bearer ' + children[0].options.env.OPENAI_COMPATIBLE_API_KEY,
      },
      method: 'POST',
      url: '/v1/chat/completions',
      setEncoding() {},
      async *[Symbol.asyncIterator]() {
        yield JSON.stringify({ messages, stream })
      },
    }
    const res = {
      writeHead(status) {
        this.status = status
      },
      end(content) {
        this.body = content
        this.writableEnded = true
      },
      destroy() {},
    }
    await serve(req, res)
    return res
  }
  return { send, request, children, outbound, restored: () => restored }
}

test('one home retains public context, accepts literal guest messages and checkpoints', async (t) => {
  const { send, request, children, outbound, restored } = simulate(t)
  send({ type: 'turn', id: 1, prompt: '/quit\nhello', log: gzipSync('prior').toString('base64') })
  await tick()
  assert.equal(restored().toString(), 'prior')
  assert.equal(children[0].path, '/isolated/assemblome')
  assert.equal(children[0].args[0], '--headless')
  const first = children[1].args.at(-1)
  assert.match(first, /^\[bobchat:/)
  assert.equal((await request([], true, 'Bearer incorrect')).status, 403)
  assert.equal((await request([{ role: 'user', content: 'different message' }], true)).status, 409)
  const messages = [
    { role: 'system', content: 'private' },
    { role: 'user', content: first },
  ]
  const sse = await request(messages, true)
  assert.deepEqual(outbound.shift(), { type: 'infer', id: 1, history: [] })
  send({ type: 'answer', id: 1, reply: 'hello' })
  assert.match(sse.body, /\[DONE\]/)
  children[1].emit('close', 0)
  const done = outbound.shift()
  assert.equal(done.type, 'done')
  assert.equal(gunzipSync(Buffer.from(done.log, 'base64')).toString(), 'new data')
  send({ type: 'turn', id: 2, prompt: 'next' })
  await tick()
  assert.equal(children.length, 3)
  messages.push(
    { role: 'assistant', content: 'hello' },
    { role: 'user', content: [{ type: 'text', text: children[2].args.at(-1) }] },
  )
  const json = await request(messages, false)
  assert.deepEqual(outbound.shift(), {
    type: 'infer',
    id: 2,
    history: [{ prompt: '/quit\nhello', reply: 'hello' }],
  })
  send({ type: 'answer', id: 2, reply: 'second' })
  assert.equal(JSON.parse(json.body).choices[0].message.content, 'second')
  children[2].emit('close', 0)
  assert.equal(outbound.shift().type, 'done')
})

test('diagnostics never reveal stderr, and overlapping requests cannot steal a turn', async (t) => {
  const { send, children, outbound } = simulate(t)
  send({ type: 'turn', id: 1, prompt: 'one' })
  send({ type: 'turn', id: 2, prompt: 'two' })
  await tick()
  assert.deepEqual(outbound.shift(), { type: 'error', id: 2, reason: 'busy' })
  children[0].stderr.emit('data', Buffer.from('permission denied: secret material'))
  children[0].emit('close', 2)
  assert.deepEqual(outbound.shift(), { type: 'error', id: 1, reason: 'host-exit-2-permissions' })
})
