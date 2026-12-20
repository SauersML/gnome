import { publicCalls } from '../activity.js'
import recovery from './recovery.txt'
import ban from './ban.txt'
import calls from './calls.txt'
import { withOwnerNote, decisionPrompt } from './operator.js'
import { imageHint } from './prompt.js'
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import start from './start.txt'
import house from './house.txt'
import bridge from './home-bridge.txt'
import binary from './assemblome.bin'
import draw from './draw.txt'
import fileHelpers from './files.txt'
import { pngBytes, snapshot } from './artifacts.js'
import { readJSON, visible, replyText, MAX_PROMPT } from '../room.js'
import { endpoints, destination, active } from './policy.js'

const BUILD = 'home-6'
const entry =
  'const BUILD=' +
  JSON.stringify(BUILD) +
  ';const BAN_SOURCE=' + JSON.stringify(ban) +
  ';const HOUSE_SOURCE=' +
  JSON.stringify(house) +
  ';' +
  'const DRAW_SOURCE=' +
  JSON.stringify(draw) +
  ';\n' +
  recovery + '\n' +
  calls + '\n' +
  fileHelpers +
  '\n' +
  start.replace('// HOME_BRIDGE', () => bridge)
const BOX_NAME = 'shared-room-v1'
const SIX_HOURS = 21600000
const deny = (status = 403) => new Response(null, { status })

export class Egress extends WorkerEntrypoint {
  async fetch(req) {
    const alias = req.headers.get('authorization')?.slice(7)
    const kind =
      req.method === 'GET' &&
      req.url === 'https://registry.npmjs.org/__bob_internal__/assemblome-linux-x86_64'
        ? 'house'
        : destination(req, alias)
    if (!kind) return deny()
    const box = this.env.BOX.getByName(BOX_NAME)
    const permission = await box.allow(kind, alias ?? null)
    if (!permission) return deny(429)
    if (kind === 'house')
      return new Response(binary.slice(0), {
        headers: { 'Content-Type': 'application/octet-stream' },
      })
    if (kind === 'install') return fetch(endpoints.install, { redirect: 'manual' })
    if (!active(this.env.SESSION, 10)) return deny(401)
    let body
    if (kind === 'chat') {
      try {
        const request = await readJSON(req, 524288)
        if (!Array.isArray(request.messages)) return deny(400)
        if (Array.isArray(request.tools) &&
            request.tools.some(t => t?.function?.name === 'mcp__bobchat__ban_ip'))
          console.info('bobchat named tool present', permission === 'decision' ? 'decision' : 'chat')
        request.messages = withOwnerNote(request.messages, permission === 'decision')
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
    if (permission === 'decision') console.info('bobchat decision accepted by inference')
    return new Response(r.body, {
      headers: { 'content-type': r.headers.get('content-type') || 'application/json' },
    })
  }
}

export class BobBox extends DurableObject {
  lease = null
  constructor(ctx, env) {
    super(ctx, env)
    if (ctx.container.running)
      ctx.blockConcurrencyWhile(() => ctx.container.setInactivityTimeout(SIX_HOURS))
  }
  allow(kind, alias) {
    const lease = this.lease
    if (!lease || Date.now() > lease.until || !Object.hasOwn(lease.budget, kind)) return false
    if (kind !== 'install' && kind !== 'house' && alias !== lease.alias) return false
    if (--lease.budget[kind] < 0) return false
    return kind === 'chat' && lease.decision ? 'decision' : true
  }
  async alarm() {
    const container = this.ctx.container
    if (!active(this.env.SESSION, 0)) {
      if (container.running) await container.destroy()
      return
    }
    if (!container.running) {
      await this.ensureReady()
      return
    }
    await container.setInactivityTimeout(SIX_HOURS)
    await this.schedule()
  }
  async schedule() {
    const expiry = JSON.parse(this.env.SESSION).until * 1000
    await this.ctx.storage.setAlarm(Math.min(expiry, Date.now() + 3 * 3600000))
  }
  async health() {
    const meta = await this.ctx.storage.get('last-success')
    return { build: BUILD, running: this.ctx.container.running, busy: Boolean(this.lease), apologyTurn: await this.ctx.storage.get('bob-apology-sent'), lastFailure: await this.ctx.storage.get('last-failure'), meta }
  }
  async ensureReady() {
    const c = this.ctx.container
    if (this.lease) return this.lease.accepting && c.running
    if (c.running) {
      try {
        const port = c.getTcpPort(8080)
        const r = await port.fetch('http://box/ready', { signal: AbortSignal.timeout(2000) })
        if ((await r.text()) === 'ready' && r.headers.get('x-bob-build') === BUILD) return true
      } catch {}
      if (this.lease) return this.lease.accepting
    }
    if (this.lease) return this.lease.accepting
    return this.run('', [], true)
  }
  async activity() {
    const lease = this.lease
    if (!lease?.turnId || !lease.accepting || !this.ctx.container.running) return null
    if (lease.nextPoll > Date.now()) return lease.latest ?? null
    lease.nextPoll = Date.now() + 800
    try {
      const port = this.ctx.container.getTcpPort(8080)
      const response = await port.fetch('http://box/activity', { signal: AbortSignal.timeout(600) })
      const data = await readJSON(response, 40000)
      if (lease === this.lease && data.id === lease.turnId)
        lease.latest = { id: lease.turnId, calls: publicCalls(data.calls, false, lease.alias) }
    } catch {}
    return lease === this.lease ? lease.latest ?? null : null
  }
  async run(prompt, history, warmOnly = false, { turnId = null, speaker = null, decision = false } = {}) {
    if (this.lease && !warmOnly) await this.lease.finished
    if (this.lease) throw Error('Busy')
    let release
    const finished = new Promise((resolve) => {
      release = resolve
    })
    const container = this.ctx.container
    const alias = crypto.randomUUID()
    let cold = !container.running
    this.lease = {
      alias,
      turnId,
      decision,
      accepting: !cold,
      finished,
      until: Date.now() + 120000,
      budget: { install: 0, house: 0, chat: 16, info: 8 },
    }
    const started = Date.now()
    let phase = 'startup'
    try {
      if (!cold) {
        const prior = await container
          .getTcpPort(8080)
          .fetch('http://box/ready', { signal: AbortSignal.timeout(3000) })
        if ((await prior.text()) === 'ready' && prior.headers.get('x-bob-build') !== BUILD) {
          this.lease.accepting = false
          await container.destroy()
          cold = true
        }
      }
      if (cold) {
        this.lease.budget.house = 1
        this.lease.budget.install = 1
        const interceptor = this.ctx.exports.Egress({ props: {} })
        for (const url of [endpoints.install, endpoints.chat]) {
          await container.interceptOutboundHttps(new URL(url).hostname, interceptor)
        }
        container.start({
          entrypoint: ['/usr/local/bin/node', '--expose-gc', '-e', entry],
          env: { NODE_EXTRA_CA_CERTS: '/etc/cloudflare/certs/cloudflare-containers-ca.crt' },
          enableInternet: false,
        })
      }
      await container.setInactivityTimeout(SIX_HOURS)
      await this.schedule()
      let ready = false
      for (let i = 0; i < 45; i++) {
        if (i || cold) await new Promise((res) => setTimeout(res, 500))
        if (!container.running) break
        try {
          const r = await container.getTcpPort(8080).fetch('http://box/ready')
          if ((await r.text()) === 'ready') {
            ready = true
            break
          }
        } catch {}
      }
      if (!ready) {
        await container.destroy()
        throw Error('Sandbox unavailable')
      }
      this.lease.accepting = true
      if (warmOnly) return true
      const files = await this.ctx.storage.get('workspace')
      const log = await this.ctx.storage.get('home-v1')
      const apology = !(await this.ctx.storage.get('bob-apology-sent'))
      const lease = {
        token: alias,
        refreshToken: '',
        userId: 'public-room',
        expiresAt: Math.floor(Date.now() / 1000) + 180,
      }
      phase = 'request'
      const r = await container.getTcpPort(8080).fetch('http://box/turn', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          turnId,
          history,
          lease,
          files,
          log,
          speaker,
          apology,
          decision,
          hint: decision ? '' : imageHint(prompt, history),
        }),
        signal: AbortSignal.timeout(90000),
      })
      const result = await readJSON(r, 5200000)
      phase = result.stage === 'empty' ? 'empty' : 'response'
      const images = Array.isArray(result.images)
        ? result.images.slice(0, 2).map(pngBytes).filter(Boolean)
        : []
      const reply = replyText(result.reply)
      if (
        !['done', 'empty'].includes(result.stage) ||
        (!reply && !images.length && !(decision && result.bans?.length)) ||
        reply.includes(alias)
      )
        throw Error('Incomplete turn')
      const meta = {
        mode: result.mode,
        reason: result.reason,
        seen: result.seen,
        logSize: result.homeLog?.length,
        tools: result.tools,
        attempts: result.attempts,
      }
      const calls = publicCalls(result.calls, true, alias)
      const bans = Array.isArray(result.bans)
        ? result.bans.filter(id => typeof id === 'string' && /^[0-9A-F]{8}$/.test(id)).slice(0, 256)
        : []
      if (apology) await this.ctx.storage.put('bob-apology-sent', turnId || true)
      if (typeof result.homeLog === 'string' && result.homeLog.length <= 1400000)
        await this.ctx.storage.put('home-v1', result.homeLog).catch(() => { meta.checkpointFailed = true })
      await this.ctx.storage.put('last-success', { ...meta, ts: Date.now(), images: images.length })
      const saved = snapshot(result.files)
      if (saved) await this.ctx.storage.put('workspace', saved)
      return { reply, images, calls, bans, interrupted: result.interrupted === true }
    } catch (error) {
      if (turnId) await this.ctx.storage.put('last-failure', { turnId, phase, elapsed: Date.now() - started })
      // Only startup failures guarantee the CLI never received a request.
      if (phase === 'startup' && !warmOnly) return { notStarted: true }
      throw error
    } finally {
      this.lease = null
      release()
    }
  }
}
// Service binding only. No HTTP handler can submit a prompt.
export default class Runtime extends WorkerEntrypoint {
  fetch() {
    return deny(404)
  }
  async ready() {
    if (!active(this.env.SESSION)) return false
    return this.env.BOX.getByName(BOX_NAME).ensureReady()
  }
  async health() {
    return this.env.BOX.getByName(BOX_NAME).health()
  }
  async activity() {
    return this.env.BOX.getByName(BOX_NAME).activity()
  }
  async decide(posts, reported = false) {
    if (!active(this.env.SESSION) || !Array.isArray(posts) || !posts.length || posts.length > 12)
      throw Error('Decision unavailable')
    const prompt = decisionPrompt(reported === true)
    return this.env.BOX.getByName(BOX_NAME).run(prompt, posts, false, { decision: true })
  }
  async turn(prompt, history, options = {}) {
    if (typeof options !== 'object' || !options) throw Error('Invalid chat turn')
    if (!active(this.env.SESSION) || !visible(prompt, MAX_PROMPT)) throw Error('Room unavailable')
    return this.env.BOX.getByName(BOX_NAME).run(prompt, history, false, { turnId: options.turnId, speaker: options.speaker })
  }
}
