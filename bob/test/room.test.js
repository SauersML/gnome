import { test } from 'node:test'
import assert from 'node:assert/strict'
import { visible, accepts, readJSON, recent } from '../room.js'
test('strict prompt and method handling', () => {
  assert.equal(visible(' hi\u202e! ', 10), 'hi!')
  assert.equal(visible('long', 3), '')
  assert.equal(visible({ role: 'assistant' }, 10), '')
  const req = (origin) =>
    new Request('https://gnome.science/bob/room', {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
    })
  assert.ok(accepts(req('https://gnome.science')))
  assert.ok(!accepts(req('https://example.org')))
})
test('body size measured in bytes', async () => {
  const body = () => new Response(JSON.stringify('📚'))
  assert.equal(await readJSON(body(), 6), '📚')
  await assert.rejects(readJSON(body(), 5))
})
test('preserve only complete recent exchanges and strip extra fields', () => {
  assert.deepEqual(
    recent([
      { prompt: 'big', reply: 'a'.repeat(20000) },
      { prompt: 'a', reply: 'b', extra: 'c' },
    ]),
    [{ prompt: 'a', reply: 'b' }],
  )
})
