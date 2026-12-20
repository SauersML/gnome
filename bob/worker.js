import { attachActivity } from './activity.js'
import { identity } from './identity.js'
import { submit } from './submit.js'
import { publicTurn } from './moderation.js'
import { initRoom, wakePending, dispatchBatch } from './queue.js'
import { cursorFor, historyPage } from './history.js'
import { reportPosts } from './decisions.js'
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import page from './index.html'
import style from './room.css'
import client from './client.txt'
import { formatReply } from './markdown.js'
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
const json = (data, status = 200, cookie) =>
  Response.json(data.turns ? { ...data, turns: data.turns.map(publicTurn).map(formatReply) } : data, {
    status,
    headers: cookie ? { ...headers, 'Set-Cookie': cookie } : headers,
  })
const assets = new Map([
  ['/bob', [page, 'text/html']],
  ['/bob/', [page, 'text/html']],
  ['/bob/room.css', [style, 'text/css']],
  ['/bob/markdown-it-license.txt', [license, 'text/plain']],
  ['/bob/client.js', [client, 'text/javascript']],
])

export class PublicRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    initRoom(this.sql)
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS room_key(id INTEGER PRIMARY KEY,secret BLOB NOT NULL)',
    )
    this.sql.exec(
      'INSERT OR IGNORE INTO room_key VALUES(1,?)',
      crypto.getRandomValues(new Uint8Array(32)).buffer,
    )
    this.secret = new Uint8Array(
      this.sql.exec('SELECT secret FROM room_key WHERE id=1').one().secret,
    )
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
  identify(cookie, address) {
    return identity(
      { headers: new Headers({ cookie: cookie, 'cf-connecting-ip': address }) },
      this.secret,
    )
  }
  async ask(prompt, guest, cursor) {
    const result = this.ctx.storage.transactionSync(() => submit(this.sql, prompt, guest, cursor))
    if (result.status === 202) await wakePending(this.ctx.storage)
    return result
  }
  async report(ids) {
    this.ctx.storage.transactionSync(() => reportPosts(this.sql, ids))
    if (!this.running) await this.ctx.storage.setAlarm(Date.now())
    return this.sql.exec('SELECT id,pending FROM owner_reports ORDER BY id DESC LIMIT 12').toArray()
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

// Only authenticated service bindings can call report(). No public HTTP route.
export default class RoomService extends WorkerEntrypoint {
  async report(ids) {
    return this.env.ROOM.getByName('public-v1').report(ids)
  }
  async fetch(request) {
    const env = this.env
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
    const { viewerId, network, cookie } = await room.identify(
      (request.headers.get('cookie') || '')
        .split(';')
        .filter((s) => s.trim().startsWith('__Host-bob-guest='))
        .join(';'),
      request.headers.get('cf-connecting-ip') || '',
    )
    if (request.method === 'GET') {
      const page = await room.state(cursor)
      if (online && page.turns.some((t) => t.status === 'submitted')) {
        try {
          attachActivity(page.turns, await env.RUNNER.activity())
        } catch {} // Older runners and missed updates must never block the feed.
      }
      return json({ ...page, online, viewerId }, 200, cookie)
    }
    if (!accepts(request)) return json({ error: 'Public room requests only.' }, 403)
    if (!online) return json({ error: 'Bob is offline.' }, 503)
    try {
      const prompt = visible((await readJSON(request, 8192)).prompt, MAX_PROMPT)
      if (!prompt) return json({ error: 'Enter a message up to 1,600 characters.' }, 400)
      const result = await room.ask(prompt, { viewerId, network }, cursor)
      return json({ ...result, viewerId }, result.status, cookie)
    } catch {
      return json({ error: 'Unable to submit this message.' }, 400)
    }
  }
}
