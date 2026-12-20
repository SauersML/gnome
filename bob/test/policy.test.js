import { test } from 'node:test'
import assert from 'node:assert/strict'
import { active, endpoints, destination } from '../runner/policy.js'

test('a sandbox can only install the pinned CLI and invoke the two inference routes', () => {
  const classify = (url, method = 'GET', alias = 'one') =>
    destination(new Request(url, { method, headers: { authorization: 'Bearer ' + alias } }), 'one')
  assert.equal(classify(endpoints.install), 'install')
  assert.equal(classify(endpoints.info), 'info')
  assert.equal(classify(endpoints.chat, 'POST'), 'chat')
  assert.equal(classify(endpoints.profile), null)
  assert.equal(classify(endpoints.chat, 'POST', 'another'), null)
  assert.equal(classify(endpoints.chat), null)
  assert.equal(classify(endpoints.info + '?next=other'), null)
  assert.equal(classify(endpoints.install.replace('2.1.0', 'latest')), null)
  assert.equal(classify('https://example.com/'), null)
})
test('fail closed on invalid or expiring sessions', () => {
  const value = (seconds) => JSON.stringify({ token: 'test', until: Date.now() / 1000 + seconds })
  assert.equal(active(value(120)), true)
  assert.equal(active(value(90)), false)
  assert.equal(active(value(-1)), false)
  for (const v of [undefined, '', '{}', 'null', 'invalid']) assert.equal(active(v), false)
})
