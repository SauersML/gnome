import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicTurn, contextTurns } from '../moderation.js'

test('pagination keeps IDs and hides the entire offending exchange without mutating it', () => {
  const original = { id: 11, prompt: 'n1gg3r', reply: 'reply to spam', images: 1, status: 'done' }
  assert.deepEqual(publicTurn(original), {
    id: 11,
    status: 'hidden',
    prompt: '',
    reply: '',
    images: 0,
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
  assert.equal(publicTurn(clean).reply, 'example [removed]')
  assert.deepEqual(contextTurns([original, clean]), [
    { prompt: 'shit happens', reply: 'example [removed]' },
  ])
})
