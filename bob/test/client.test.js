import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const client = readFileSync(new URL('../client.txt', import.meta.url), 'utf8')
function setup(room) {
  function node() {
    return {
      value: '',
      children: [],
      classList: { toggle() {} },
      addEventListener(event, handler) {
        this[event] = handler
      },
      get firstElementChild() {
        return this.children[0]
      },
      getBoundingClientRect() {
        return { top: 100 }
      },
      prepend(...items) {
        this.children.unshift(...items)
      },
      append(...items) {
        for (const item of items) {
          item.remove = () => {
            this.children = this.children.filter((v) => v !== item)
          }
          let current = item
          const replace = (next) => {
            const i = this.children.indexOf(current)
            this.children.splice(i, 1, next)
            current = next
            next.replaceWith = replace
          }
          item.replaceWith = replace
        }
        this.children.push(...items)
      },
    }
  }
  const ids = Object.fromEntries(
    ['empty', 'earlier', 'thread', 'count', 'prompt', 'state', 'notice', 'form', 'button'].map(
      (id) => [id, node()],
    ),
  )
  ids.form.querySelector = () => ids.button
  const document = {
    getElementById: (id) => ids[id],
    querySelector: () => ids.form,
    createElement: node,
    createTextNode: (text) => ({ text }),
    documentElement: { scrollHeight: 500 },
    body: { scrollHeight: 500 },
    addEventListener() {},
  }
  const context = {
    window: { scrollTo() {}, scrollBy() {} },
    scrollY: 0,
    innerHeight: 800,
    document,
    AbortSignal,
    setInterval() {},
    fetch: async () => Response.json(room),
  }
  runInNewContext(client, context)
  return { ids, context }
}
const flush = () => new Promise((resolve) => setImmediate(resolve))
test('room loads guest and Bob content as text and retains draft after an error', async () => {
  const prompt = '<b>literal</b>'
  const { ids, context } = setup({
    online: true,
    busy: false,
    turns: [{ id: 1, ts: 123, prompt, reply: 'hi' }],
  })
  await flush()
  assert.equal(ids.state.textContent, 'Online')
  assert.equal(ids.empty.hidden, true)
  assert.equal(ids.thread.children[0].children[0].textContent, 'Guest')
  assert.equal(ids.thread.children[1].children[0].textContent, 'Bob')
  assert.equal(ids.thread.children[0].children[1].text, prompt)
  assert.equal(ids.thread.children[1].children[1].text, 'hi')
  assert.equal(ids.button.disabled, true)
  ids.prompt.value = 'Hello'
  ids.prompt.input()
  assert.equal(ids.button.disabled, false)
  context.fetch = async () => Response.json({ error: 'Room busy' }, { status: 409 })
  await ids.form.submit({ preventDefault() {} })
  assert.equal(ids.notice.textContent, 'Room busy')
  assert.equal(ids.prompt.value, 'Hello')
})
test('expired session displays history and disables submission', async () => {
  const { ids } = setup({
    online: false,
    busy: false,
    turns: [{ id: 1, ts: 123, prompt: 'test', reply: 'ok' }],
  })
  await flush()
  ids.prompt.value = 'draft'
  ids.prompt.input()
  assert.equal(ids.state.textContent, 'Offline')
  assert.equal(ids.button.disabled, true)
  assert.equal(ids.thread.children.length, 2)
})

test('paging backwards preserves previously loaded messages across updates', async () => {
  const turn = (id) => ({ id, prompt: 'question ' + id, reply: 'answer ' + id })
  const { ids, context } = setup({ online: true, busy: false, turns: [turn(3)], hasOlder: true })
  await flush()
  assert.equal(ids.earlier.hidden, false)
  const requests = []
  context.fetch = async (url) => {
    requests.push(url)
    return Response.json(
      url.includes('before')
        ? { turns: [turn(1), turn(2)], hasOlder: false }
        : { online: true, busy: false, turns: [turn(4)], hasNewer: false },
    )
  }
  await ids.earlier.click()
  assert.equal(ids.earlier.hidden, true)
  await context.sync()
  assert.deepEqual(requests, ['/bob/room?before=3', '/bob/room?after=3'])
  assert.deepEqual(
    ids.thread.children.map((c) => c.children[1].text),
    [1, 2, 3, 4].flatMap((i) => ['question ' + i, 'answer ' + i]),
  )
})

test('queued post, dispatch and reply with a drawing replace each other in place', async () => {
  const { ids, context } = setup({ online: true, turns: [] })
  await flush()
  const turn = { id: 1, prompt: 'Draw it', reply: '', status: 'queued' }
  ids.prompt.value = turn.prompt
  ids.prompt.input()
  let accept
  context.fetch = () =>
    new Promise((r) => {
      accept = r
    })
  const sending = ids.form.submit({ preventDefault() {} })
  assert.equal(ids.thread.children.at(-1).children[1].text, turn.prompt)
  accept(Response.json({ online: true, turns: [turn] }, { status: 202 }))
  await sending
  assert.equal(ids.thread.children.at(-1).textContent, 'Queued')
  ids.prompt.value = 'another'
  ids.prompt.input()
  assert.equal(ids.button.disabled, false)
  turn.status = 'submitted'
  context.fetch = async () => Response.json({ online: true, turns: [turn] })
  await context.sync()
  assert.match(ids.thread.children.at(-1).textContent, /Sent to the runner/)
  turn.status = 'done'
  turn.images = 1
  turn.reply = 'Here'
  await context.sync()
  assert.equal(ids.thread.children.length, 2)
  assert.equal(ids.thread.children[1].children[2].children[0].src, '/bob/images/1/0.png')
})
