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

test('ordinary chat is free of drawing instructions and image requests get the helper', async () => {
  const { imageHint } = await import('../runner/prompt.js')
  for (const message of ['who are you', 'sup bob', 'What is the capital of France?'])
    assert.equal(imageHint(message), '')
  for (const message of ['Draw a bird', 'Make an image', 'plot a sine wave'])
    assert.match(imageHint(message), /BOB_IMAGES/)
})
