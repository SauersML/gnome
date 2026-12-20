import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicTurn, contextTurns } from '../moderation.js'

test('pagination keeps IDs and hides guest text while preserving the original reply and images', () => {
  const original = { id: 11, prompt: 'n1gg3r', reply: 'reply to spam', images: 1, status: 'done' }
  assert.deepEqual(publicTurn(original), {
    id: 11,
    status: 'done',
    prompt: '[Guest message hidden]',
    reply: 'reply to spam',
    images: 1,
  })
  assert.equal(original.reply, 'reply to spam')
  assert.equal(original.images, 1)
  const clean = {
    id: 12,
    prompt: 'shit happens',
    reply: 'example n1gg3r',
    images: 0,
    status: 'done',
  }
  assert.equal(publicTurn(clean).reply, 'example n1gg3r')
  assert.deepEqual(contextTurns([original, clean]), [
    { prompt: '[Guest message hidden]', reply: 'reply to spam' },
    { prompt: 'shit happens', reply: 'example n1gg3r' },
  ])
})
