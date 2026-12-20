import { initRoom, enqueue, repeatedPaste, wakePending, dispatchBatch } from './queue.js'
import { cursorFor, historyPage } from './history.js'
import { DurableObject } from 'cloudflare:workers'
import page from './index.html'
import style from './room.css'
import client from './client.txt'
import markdown from './node_modules/markdown-it/dist/browser/markdown-it.umd.min.js' with { type: 'text' }
import license from './node_modules/markdown-it/LICENSE' with { type: 'text' }
import { visible, accepts, readJSON, MAX_PROMPT } from './room.js'

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cache-Control': 'no-store',
}
const json = (data, status = 200) => Response.json(data, { status, headers })
const assets = new Map([
  ['/bob', [page, 'text/html']],
  ['/bob/', [page, 'text/html']],
  ['/bob/room.css', [style, 'text/css']],
  ['/bob/markdown-it.js', ['/*!\n' + license + '\n*/\n' + markdown, 'text/javascript']],
  ['/bob/client.js', [client, 'text/javascript']],
])

export class PublicRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    initRoom(this.sql)
    // Repair missing wakes on a cold start, even if the next visitor only reads.
    ctx.blockConcurrencyWhile(() => wakePending(ctx.storage, 0))
  }
  state(cursor) {
    return historyPage(this.sql, cursor)
  }
  image(id, slot) {
    return (
      this.sql.exec('SELECT png FROM artwork WHERE turn=? AND slot=?', id, slot).toArray()[0]
        ?.png ?? null
    )
  }
  async ask(prompt, key, cursor) {
    const result = this.ctx.storage.transactionSync(() => enqueue(this.sql, prompt, key, cursor))
    if (result.status === 202) await wakePending(this.ctx.storage)
    return result
  }
  async alarm() {
    if (this.running) return
    this.running = true
    try {
      await dispatchBatch(this.ctx.storage, this.env.RUNNER)
    } finally {
      this.running = false
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname
    if (assets.has(path) && ['GET', 'HEAD'].includes(request.method)) {
      const [body, type] = assets.get(path)
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: { ...headers, 'Content-Type': type + '; charset=utf-8' },
      })
    }
    const match = path.match(/^\/bob\/images\/([1-9]\d{0,14})\/([01])\.png$/)
    if (match && request.method === 'GET') {
      const bytes = await env.ROOM.getByName('public-v1').image(Number(match[1]), Number(match[2]))
      if (!bytes) return json({ error: 'Not found' }, 404)
      return new Response(bytes, {
        headers: {
          ...headers,
          'Content-Type': 'image/png',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      })
    }
    if (path !== '/bob/room') return json({ error: 'Not found' }, 404)
    const cursor = cursorFor(url, request.method)
    if (!cursor) return json({ error: 'Invalid history cursor.' }, 400)
    let online = false
    try {
      online = Boolean(env.RUNNER && (await env.RUNNER.ready()))
    } catch {}
    const room = env.ROOM.getByName('public-v1')
    if (request.method === 'GET') return json({ ...(await room.state(cursor)), online })
    if (!accepts(request)) return json({ error: 'Public room requests only.' }, 403)
    if (!online) return json({ error: 'Bob is offline.' }, 503)
    try {
      const prompt = visible((await readJSON(request, 8192)).prompt, MAX_PROMPT)
      if (!prompt) return json({ error: 'Enter a message up to 1,600 characters.' }, 400)
      if (prompt.length >= 512 && repeatedPaste(prompt, (await room.state({})).turns))
        return json({ error: 'That long message is already in the room.' }, 429)
      const bucket = Math.floor(Date.now() / 3600000)
      const identity = request.headers.get('cf-connecting-ip') ?? 'unknown'
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(bucket + '|' + identity),
      )
      const key = 'visitor-' + Array.from(new Uint8Array(digest).slice(0, 12)).join('-')
      const result = await room.ask(prompt, key, cursor)
      return json(result, result.status)
    } catch {
      return json({ error: 'Unable to submit this message.' }, 400)
    }
  },
}
