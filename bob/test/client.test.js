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
      replaceChildren() {
        this.children = []
      },
      append(...items) {
        this.children.push(...items)
      },
    }
  }
  const ids = Object.fromEntries(
    ['empty', 'thread', 'count', 'prompt', 'state', 'notice', 'form', 'button'].map((id) => [
      id,
      node(),
    ]),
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
    window: { scrollTo() {} },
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
