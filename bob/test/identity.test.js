import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { identity } from '../identity.js'

const secret = () => crypto.getRandomValues(new Uint8Array(32))
const request = (headers = {}) => new Request('https://gnome.science/bob/room', { headers })
const cookiePair = (result) => result.cookie.split(';')[0]
const ip = '192.0.2.31'

test('first visit gets an opaque, host-only, seven-day cookie and a separate public ID', async () => {
  const key = secret()
  const first = await identity(request({ 'CF-Connecting-IP': ip }), key)
  const [pair, ...attributes] = first.cookie.split('; ')
  assert.match(pair, /^__Host-bob-guest=[0-9a-f]{32}$/)
  assert.deepEqual(attributes.sort(), ['HttpOnly', 'Max-Age=604800', 'Path=/', 'SameSite=Lax', 'Secure'])
  assert.match(first.viewerId, /^[0-9A-F]{8}$/)
  assert.match(first.network, /^[a-f0-9]{64}$/)
  const sign = (message) => createHmac('sha256', key).update(message).digest('hex')
  assert.equal(first.viewerId, sign('guest:' + pair.split('=')[1]).slice(0, 8).toUpperCase())
  assert.equal(first.network, sign('network:' + ip))
  assert.ok(!JSON.stringify(first).includes(ip))
})

test('a recognized cookie survives network changes without resetting its lifetime', async () => {
  const key = secret()
  const first = await identity(request({ 'cf-connecting-ip': ip }), key)
  const second = await identity(
    request({ cookie: 'other=abc; ' + cookiePair(first) + '; tail=123', 'cf-connecting-ip': '192.0.2.32' }),
    key,
  )
  assert.equal(second.viewerId, first.viewerId)
  assert.notEqual(second.network, first.network)
  assert.deepEqual(Object.keys(second).sort(), ['network', 'viewerId'])
})

test('clearing a cookie changes the browser identity but preserves the network tag', async () => {
  const key = secret()
  const req = request({ 'cf-connecting-ip': ip })
  const first = await identity(req, key)
  const second = await identity(req, key)
  assert.notEqual(cookiePair(second), cookiePair(first))
  assert.equal(second.network, first.network)
})

test('room keys isolate the same browser and address', async () => {
  const key = secret()
  const first = await identity(request({ 'cf-connecting-ip': ip }), key)
  const req = request({ 'cf-connecting-ip': ip, cookie: cookiePair(first) })
  const same = await identity(req, key.slice())
  assert.deepEqual(same, { viewerId: first.viewerId, network: first.network })
  const other = await identity(req, secret())
  assert.notEqual(other.network, first.network)
  assert.notEqual(other.viewerId, first.viewerId)
})

test('only the edge address is used, never a forwarding chain or fallback shared bucket', async () => {
  const key = secret()
  const extra = { 'X-Forwarded-For': ip, 'X-Real-IP': ip, Forwarded: 'for=' + ip }
  assert.equal((await identity(request(extra), key)).network, null)
  for (const invalid of ['', 'unknown', '1.2.3.999', ':::', ip + ', 192.0.2.3'])
    assert.equal((await identity(request({ ...extra, 'cf-connecting-ip': invalid }), key)).network, null)
  const from = (addr) => identity(request({ ...extra, 'CF-Connecting-IP': addr }), key)
  const v6 = await from('2001:DB8:0:0:0:0:0:1')
  assert.match(v6.network, /^[a-f0-9]{64}$/)
  assert.equal((await from('2001:db8::1')).network, v6.network)
  assert.notEqual((await from('2001:db8::2')).network, v6.network)
})

test('replace malformed, duplicated and lookalike cookie values', async () => {
  const key = secret()
  const pair = cookiePair(await identity(request(), key))
  for (const cookie of [pair.slice(0, -1), pair + '0', 'x' + pair, pair + '; ' + pair, '__Host-bob-guest=guest']) {
    const replacement = await identity(request({ cookie }), key)
    assert.match(cookiePair(replacement), /^__Host-bob-guest=[0-9a-f]{32}$/)
    assert.notEqual(cookiePair(replacement), pair)
  }
})

test('refuse absent or incorrectly sized room secrets', async () => {
  for (const invalid of [undefined, 'bad', new Uint8Array(31), new Uint8Array(33)])
    await assert.rejects(identity(request(), invalid), /32-byte/)
})
