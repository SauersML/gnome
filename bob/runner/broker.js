import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import entry from './start.txt'
import { readJSON, visible, MAX_REPLY, MAX_PROMPT } from '../room.js'
import { endpoints, destination, active } from './policy.js'

const deny = (status = 403) => new Response(null, { status })

export class Egress extends WorkerEntrypoint {
  async fetch(req) {
    const kind = destination(req, this.ctx.props.alias)
    if (!kind) return deny()
    const box = this.env.BOX.getByName(this.ctx.props.id)
    if (!(await box.allow(kind))) return deny(429)
    if (kind === 'install') return fetch(endpoints.install, { redirect: 'manual' })
    if (!active(this.env.SESSION, 10)) return deny(401)
    let body
    if (kind === 'chat') {
      try {
        const request = await readJSON(req, 524288)
        if (!Array.isArray(request.messages)) return deny(400)
        body = JSON.stringify(request)
      } catch {
        return deny(400)
      }
    }
    const { token } = JSON.parse(this.env.SESSION)
    const authorization = 'Bearer ' + token
    const profile = await fetch(endpoints.profile, {
      headers: { authorization },
      redirect: 'manual',
    })
    if (!profile.ok) return deny(503)
    const { instances } = await profile.json()
    if (instances?.length !== 1) return deny(503)
    const current = instances[0]
    if (!current.instance_id || current.teams?.length !== 1 || !current.teams[0].id)
      return deny(503)
    const headers = new Headers({
      authorization,
      'content-type': 'application/json',
      'x-instance-id': current.instance_id,
      'x-team-id': current.teams[0].id,
    })
    for (const key of [
      'accept',
      'user-agent',
      'x-client-version',
      'x-ibm-client-id',
      'x-bob-client',
      'x-bob-version',
    ]) {
      if (req.headers.has(key)) headers.set(key, req.headers.get(key))
    }
    const r = await fetch(endpoints[kind], {
      method: req.method,
      headers,
      body,
      redirect: 'manual',
    })
    if (!r.ok) return deny(502)
    return new Response(r.body, {
      headers: { 'content-type': r.headers.get('content-type') || 'application/json' },
    })
  }
}

export class BobBox extends DurableObject {
  budget = { install: 1, chat: 8, info: 4 }
  allow(kind) {
    return Object.hasOwn(this.budget, kind) && --this.budget[kind] >= 0
  }
  async alarm() {
    await this.ctx.container.destroy()
  }
  async run(id, prompt, history) {
    const container = this.ctx.container
    const alias = crypto.randomUUID()
    const interceptor = this.ctx.exports.Egress({ props: { id, alias } })
    for (const url of [endpoints.install, endpoints.chat]) {
      await container.interceptOutboundHttps(new URL(url).hostname, interceptor)
    }
    await this.ctx.storage.setAlarm(Date.now() + 100000)
    try {
      container.start({
        entrypoint: ['/usr/local/bin/node', '-e', entry],
        env: { NODE_EXTRA_CA_CERTS: '/etc/cloudflare/certs/cloudflare-containers-ca.crt' },
        enableInternet: false,
      })
      let ready = false
      for (let i = 0; i < 45; i++) {
        await new Promise((res) => setTimeout(res, 500))
        if (!container.running) break
        try {
          const r = await container.getTcpPort(8080).fetch('http://box/ready')
          if ((await r.text()) === 'ready') {
            ready = true
            break
          }
        } catch {}
      }
      if (!ready) throw Error('Sandbox unavailable')
      const lease = {
        token: alias,
        refreshToken: '',
        userId: 'public-room',
        expiresAt: Math.floor(Date.now() / 1000) + 180,
      }
      const r = await container.getTcpPort(8080).fetch('http://box/turn', {
        method: 'POST',
        body: JSON.stringify({ prompt, history, lease }),
        signal: AbortSignal.timeout(58000),
      })
      const result = await readJSON(r, 64000)
      const reply = visible(result.reply, MAX_REPLY)
      if (result.stage !== 'done' || !reply || reply.includes(alias)) throw Error('Incomplete turn')
      return { reply }
    } finally {
      await container.destroy()
      await this.ctx.storage.deleteAlarm()
    }
  }
}

// Service binding only. No HTTP handler can submit a prompt.
export default class Runtime extends WorkerEntrypoint {
  fetch() {
    return deny(404)
  }
  ready() {
    return active(this.env.SESSION)
  }
  async turn(prompt, history) {
    if (!this.ready() || !visible(prompt, MAX_PROMPT)) throw Error('Room unavailable')
    const id = crypto.randomUUID()
    return this.env.BOX.getByName(id).run(id, prompt, history)
  }
}
