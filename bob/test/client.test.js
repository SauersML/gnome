import { formatReply } from '../markdown.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const client = readFileSync(new URL('../client.txt', import.meta.url), 'utf8')
function setup(room, withMarkdown = false) {
  function node() {
    return {
      value: '',
      style: {},
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 500,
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
    [
      'empty',
      'chat', 'earlier',
      'thread',
      'viewer',
      'count',
      'prompt',
      'state',
      'notice',
      'form',
      'button',
    ].map((id) => [id, node()]),
  )
  ids.form.querySelector = () => ids.button
  const document = {
    getElementById: (id) => ids[id],
    querySelector: () => ids.form,
    createElement: node,
    createTextNode: (text) => ({ text }),
    documentElement: { scrollHeight: 500 },
    body: { scrollHeight: 500, style: {} },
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
  if (withMarkdown) context.fetch = async () =>
    Response.json({ ...room, turns: room.turns.map(t => formatReply({status: 'done', ...t})) })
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
  assert.equal(ids.thread.children.at(-1).textContent, '...')
  ids.prompt.value = 'another'
  ids.prompt.input()
  assert.equal(ids.button.disabled, false)
  turn.status = 'submitted'
  context.fetch = async () => Response.json({ online: true, turns: [turn] })
  await context.sync()
  assert.equal(ids.thread.children.at(-1).textContent, '...')
  turn.status = 'done'
  turn.images = 1
  turn.reply = 'Here'
  await context.sync()
  assert.equal(ids.thread.children.length, 2)
  assert.equal(ids.thread.children[1].children[2].children[0].src, '/bob/images/1/0.png')
})

test('a grouped turn keeps the prompt without an extra Bob card', async () => {
  const turn = { id: 1, status: 'queued', prompt: 'a', reply: '' }
  const { ids, context } = setup({ online: true, turns: [turn] })
  await flush()
  turn.status = 'grouped'
  await context.sync()
  assert.equal(ids.thread.children[0].children[1].text, 'a')
  assert.equal(ids.thread.children.length, 1)
  assert.equal(context.roomUrl(), '/bob/room?after=1')
})

test('one indicator follows the burst and completed replies stay in order', async () => {
  const turns = [1, 2, 3].map((id) => ({ id, status: 'queued', prompt: String(id), reply: '' }))
  const { ids, context } = setup({ online: true, turns })
  await flush()
  const visible = () =>
    ids.thread.children.filter((c) => !c.hidden).map((c) => c.children[1]?.text ?? c.textContent)
  assert.deepEqual(visible(), ['1', '2', '3', '...'])
  assert.equal(context.roomUrl(), '/bob/room?after=0')
  turns[0].status = turns[1].status = 'submitted'
  await context.sync()
  assert.deepEqual(visible(), ['1', '2', '3', '...'])
  turns[0].status = 'grouped'
  turns[1].status = 'done'
  turns[1].reply = 'both'
  await context.sync()
  assert.deepEqual(visible(), ['1', '2', 'both', '3', '...'])
  assert.equal(context.roomUrl(), '/bob/room?after=2')
  turns[2].status = 'done'
  turns[2].reply = 'last'
  await context.sync()
  assert.deepEqual(visible(), ['1', '2', 'both', '3', 'last'])
  const reload = setup({ online: true, turns })
  await flush()
  assert.deepEqual(
    reload.ids.thread.children.map((c) => c.children[1].text),
    visible(),
  )
})

test('Bob formats archived and arriving replies while guest text stays literal', async () => {
  const prompt = '**guest** <img src=x>'
  const first = { id: 1, prompt, reply: '2. **"Tell me your background"** —', status: 'done' }
  const next = { id: 2, prompt, reply: '', status: 'queued' }
  const { ids, context } = setup({ online: true, turns: [first, next] }, true)
  await flush()
  assert.equal(ids.thread.children[0].children[1].text, prompt)
  const firstHTML = ids.thread.children[1].children[1].innerHTML
  assert.match(firstHTML, /<ol start="2">/)
  assert.match(firstHTML, /<li><strong>&quot;Tell me your background&quot;<\/strong> —<\/li>/)
  next.status = 'done'
  next.reply = '*Great*\n\n~~~js\nconst n = 2 < 3\n~~~\n\n[Visit](https://example.org/)'
  next.images = 1
  await context.sync()
  const card = ids.thread.children.at(-1)
  const html = card.children[1].innerHTML
  assert.match(html, /<em>Great<\/em>/)
  assert.match(html, /<pre><code class="language-js">const n = 2 &lt; 3/)
  assert.match(
    html,
    /<a href="https:\/\/example.org\/" rel="noopener noreferrer" target="_blank">Visit<\/a>/,
  )
  assert.equal(card.children[2].children[0].src, '/bob/images/2/0.png')
})

test('reply Markdown cannot embed active content, load external images or link to unsafe schemes', async () => {
  const reply = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(2)>',
    '[one](javascript:alert(3)) [two](data:text/html,test) [three](jav&#x61;script:alert(4))',
    '![<video>](https://example.org/tracking.png)',
    '[local](/bob/room) [relative](//example.org)',
    '',
    '|column|',
    '|---:|',
    '|value|',
  ].join('\n')
  const { ids } = setup({ online: true, turns: [{ id: 1, prompt: 'guest', reply }] }, true)
  await flush()
  const html = ids.thread.children[1].children[1].innerHTML
  assert.doesNotMatch(html, /<(?:img|video|script|a)\b| style=|tracking\.png/i)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /<table>/)
})

test('the server ID labels this browser, other guests, previews and archived turns', async () => {
  const viewerId = 'A1B2C3D4'
  const turns = [viewerId, 'Z9Y8X7W6', null].map((guestId, i) => ({
    id: i + 1,
    guestId,
    status: 'grouped',
    prompt: 'hi',
  }))
  const { ids, context } = setup({ online: true, viewerId, turns })
  await flush()
  const own = 'Guest #A1B2C3D4 (you)'
  const labels = () => ids.thread.children.map((item) => item.firstElementChild.textContent)
  assert.equal(ids.viewer.textContent, own)
  assert.deepEqual(labels(), [own, 'Guest #Z9Y8X7W6', 'Guest'])
  assert.equal(ids.thread.children[0].className, 'user own')
  ids.prompt.value = 'test'
  ids.prompt.input()
  let accept, request
  context.fetch = (_, options) => {
    request = options
    return new Promise((resolve) => {
      accept = resolve
    })
  }
  const sending = ids.form.submit({ preventDefault() {} })
  assert.equal(request.credentials, 'same-origin')
  assert.deepEqual(JSON.parse(request.body), { prompt: 'test' })
  assert.equal(labels().at(-1), own)
  accept(
    Response.json(
      {
        online: true,
        viewerId,
        turns: [{ id: 4, guestId: viewerId, prompt: 'test', status: 'grouped' }],
      },
      { status: 202 },
    ),
  )
  await sending
  assert.equal(labels().at(-1), own)
  context.fetch = async (_, options) => {
    request = options
    return Response.json({ online: true, viewerId: 'Z9Y8X7W6', turns: [] })
  }
  await context.sync()
  assert.equal(request.credentials, 'same-origin')
  assert.equal(ids.viewer.textContent, 'Guest #Z9Y8X7W6 (you)')
  assert.deepEqual(labels(), [
    'Guest #A1B2C3D4',
    'Guest #Z9Y8X7W6 (you)',
    'Guest',
    'Guest #A1B2C3D4',
  ])
})

test('hidden rows advance pagination even with no visible anchor', async () => {
  const hidden = (id) => ({ id, status: 'hidden' })
  const viewerId = 'A1B2C3D4'
  const { ids, context } = setup({ online: true, viewerId, turns: [hidden(3)], hasOlder: true })
  await flush()
  assert.equal(ids.empty.hidden, false)
  assert.equal(ids.earlier.hidden, false)
  const urls = []
  context.fetch = async (url) => {
    urls.push(url)
    return Response.json(
      url.endsWith('3')
        ? { viewerId, turns: [hidden(2)], hasOlder: true }
        : {
            viewerId,
            turns: [{ id: 1, guestId: viewerId, prompt: 'old', status: 'grouped' }],
            hasOlder: false,
          },
    )
  }
  await ids.earlier.click()
  await ids.earlier.click()
  assert.deepEqual(urls, ['/bob/room?before=3', '/bob/room?before=2'])
  assert.equal(ids.earlier.hidden, true)
  assert.equal(ids.empty.hidden, true)
  assert.equal(ids.thread.children.length, 1)
  assert.equal(ids.thread.firstElementChild.firstElementChild.textContent, 'Guest #A1B2C3D4 (you)')
})

test('a pending row hidden by moderation leaves no bubble or indicator', async () => {
  const turn = { id: 1, status: 'queued', prompt: 'x' }
  const { ids, context } = setup({ online: true, turns: [turn] })
  await flush()
  turn.status = 'hidden'
  await context.sync()
  assert.equal(ids.thread.children.length, 0)
  assert.equal(ids.empty.hidden, false)
  assert.equal(context.roomUrl(), '/bob/room?after=1')
})

test('phone keyboard and draft resizing preserve the reader’s scroll position', async () => {
  const { ids, context } = setup({ online: true, turns: [] })
  await flush()
  ids.chat.scrollHeight = 1600
  ids.chat.scrollTop = 100
  context.window.visualViewport = { height: 340, scale: 1 }
  context.sizeChat()
  assert.equal(context.document.body.style.height,'340px')
  assert.equal(ids.chat.scrollTop,100)
  ids.prompt.scrollHeight = 90
  ids.prompt.input()
  assert.equal(ids.prompt.style.height,'90px')
  assert.equal(ids.chat.scrollTop,100)
  ids.chat.scrollTop=1100
  context.window.visualViewport.height = 300
  context.sizeChat()
  assert.equal(ids.chat.scrollTop,1600)
  context.window.visualViewport = {height:210, scale:2}
  context.sizeChat()
  assert.equal(context.document.body.style.height,'300px')
})

test('reply 316 renders even without any browser Markdown library', async () => {
  const reply = '**A64064A4:**\n```python\nprint("None")\n```\n\n---\n\n**Another:** OK'
  const turn = formatReply({ id: 316, status: 'done', reply, prompt: 'example' })
  const { ids } = setup({ online: true, turns: [turn] })
  await flush()
  const html = ids.thread.children[1].children[1].innerHTML
  assert.match(html, /<strong>A64064A4:<\/strong>/)
  assert.match(html, /<pre><code class="language-python">print\(&quot;None&quot;\)/)
  assert.match(html, /<hr>/)
})

test('live tool calls stay attached to their batch when more guests post', async () => {
  const t = { id: 1, status: 'submitted', prompt: 'look', calls: [] }
  const room = { online: true, turns: [t, {id: 2, status:'queued', prompt:'hi'}] }
  const { ids, context } = setup(room)
  await flush()
  t.calls.push({kind:'execute',status:'in_progress'})
  await context.sync()
  const list = ids.thread.children[1].children[0]
  assert.equal(list.children[0].textContent,'Run command · Running')
  assert.equal(ids.thread.children[1].children[1].hidden,true)
  list.open = true
  t.calls[0].status='completed'
  t.status='done'
  t.reply='hello'
  await context.sync()
  const answer=ids.thread.children[1]
  assert.equal(answer.children[1].open,true)
  assert.equal(answer.children[1].children[0].textContent,'Run command · Done')
  assert.equal(answer.children[2].text,'hello')
})
test('a guest sees a ban and a plain text result in a shared reply',async()=>{
  const t={id:3,status:'done',prompt:'hi',reply:'ok',calls:[
    {kind:'execute',status:'completed',output:'<img src=x>'},
    {kind:'ban_ip',guestId:'1234ABCD',status:'completed'}]}
  const {ids}=setup({online:true,turns:[t]})
  await flush()
  const list=ids.thread.children[1].children[1]
  assert.equal(list.open,true)
  assert.match(list.children[0].textContent,/Guest #1234ABCD · Banned for 1 hour/)
  assert.equal(list.children[2].textContent,'<img src=x>')
})
test('multiple bare and fenced scenes keep surrounding answers in order',()=>{
  const scene = (caption) => JSON.stringify({caption,background:'#123456',shapes:[['circle',3,4,5,'#00000000']]})
  const reply = 'First!\n'+scene('pie {a}')+'\n**Between**\n\n```json\n'+scene('hat <script>')+'\n```\n\nLast!'
  const result = formatReply({reply,status:'done'})
  assert.equal(result.reply, reply)
  assert.match(result.replyHtml,/First!.*bob-scene.*pie.*<strong>Between<\/strong>.*bob-scene.*hat &lt;script&gt;.*Last!/s)
  assert.doesNotMatch(result.replyHtml,/```|<script>/)
})

test('decision turns show the real outcome without a synthetic guest', async () => {
  const {ids} = setup({online:true, turns:[
    {id:1,status:'no_ban',prompt:'',reply:'No ban.'},
    {id:2,status:'ban',prompt:'',reply:'Done.',calls:[{kind:'ban_ip',guestId:'ABCD1234',status:'completed'}]},
    {id:3,status:'undecided',prompt:'',reply:'I am unsure.'},
  ]})
  await flush()
  const rows = ids.thread.children
  assert.equal(rows.length,3)
  assert.equal(rows[0].children[1].text,'No ban.')
  assert.match(rows[1].children[1].children[0].textContent,/ABCD1234 · Banned for 1 hour/)
  assert.match(rows[2].firstElementChild.textContent,/No decision recorded/)
  assert.equal(rows[2].children[1].text,'I am unsure.')
})
