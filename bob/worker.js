import { cursorFor, historyPage } from './history.js'
import { DurableObject } from 'cloudflare:workers'
import page from './index.html'
import style from './room.css'
import client from './client.txt'
import { visible, accepts, readJSON, recent, MAX_PROMPT, MAX_REPLY } from './room.js'

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cache-Control': 'no-store',
}
const json = (data, status = 200) => Response.json(data, { status, headers })
const assets = new Map([
  ['/bob', [page, 'text/html']],
  ['/bob/', [page, 'text/html']],
  ['/bob/room.css', [style, 'text/css']],
  ['/bob/client.js', [client, 'text/javascript']],
])

export class PublicRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, prompt TEXT, reply TEXT)',
    )
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY, n INTEGER, until_ms INTEGER)',
    )
    this.busy = false
  }
  state(cursor) {
    return { online: Boolean(this.env.RUNNER), busy: this.busy, ...historyPage(this.sql, cursor) }
  }
  async ask(prompt, clientKey, cursor) {
    if (!this.env.RUNNER) return { status: 503, error: 'Bob is offline.' }
    if (this.busy) return { status: 409, error: 'Bob is answering another question.' }
    const now = Date.now()
    this.sql.exec('DELETE FROM limits WHERE until_ms <= ?', now)
    const rules = [
      ['day', 100, 86400000],
      ['minute', 4, 60000],
      [clientKey, 2, 60000],
    ]
    for (const [k, cap] of rules) {
      if ((this.sql.exec('SELECT n FROM limits WHERE k=?', k).toArray()[0]?.n ?? 0) >= cap)
        return { status: 429, error: 'Room limit reached. Try again later.' }
    }
    for (const [k, , ttl] of rules)
      this.sql.exec(
        'INSERT INTO limits VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1',
        k,
        now + ttl,
      )
    this.busy = true
    try {
      // The internal service receives plain room text only. No user headers, IP or cookies.
      const result = await this.env.RUNNER.turn(prompt, recent(historyPage(this.sql).turns))
      const reply = visible(result.reply, MAX_REPLY)
      if (!reply) throw Error('Missing reply')
      this.sql.exec('INSERT INTO turns(ts,prompt,reply) VALUES(?,?,?)', Date.now(), prompt, reply)
      return { status: 200, ...this.state(cursor), busy: false }
    } catch {
      return { status: 502, error: 'Bob could not finish this turn. Your draft is still here.' }
    } finally {
      this.busy = false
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
