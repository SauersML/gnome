import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasSlur, redactSlurs } from '../slurs.js'

test('long concatenated and plural room spam is blocked and redacted', () => {
  for (const s of ['nigger'.repeat(261), 'niggers '.repeat(200), 'NIGGERNIGGERNIGGER!']) {
    assert.equal(hasSlur(s), true)
    assert.equal(hasSlur(redactSlurs(s)), false)
    assert.doesNotMatch(redactSlurs(s), /nigg/i)
  }
})
test('preserve surrounding Unicode and handle obfuscated attacks', () => {
  for (const s of [
    'n1gg3r',
    'niggr',
    'ｎｉｇｇｅｒ',
    'N. I. G. G. E. R',
    'n\u200bigge\u0301r',
    'nіggеr',
    'n!gg3r',
    'n*gg*r',
    'niGGGGERR',
    'f4gg0t',
    'kike',
    'chinks',
    'wetbacks',
    'tranny',
  ]) {
    assert.equal(hasSlur(s), true, s)
    assert.equal(redactSlurs('🌿 ' + s + '!'), '🌿 [removed]!', s)
  }
})
test('leave ordinary language, countries and profanity alone', () => {
  for (const s of [
    'Niger and Nigeria',
    'Nigerian',
    'niggling concern',
    'transmit',
    'spicy spices',
    'classic',
    'snigger',
    'a bundle of sticks',
    'fuck shit damn bitch asshole piss',
    'What the hell?',
    'Hi, Bob!',
    'n '.repeat(800),
    'The transmission takes 10 seconds.',
  ]) {
    assert.equal(hasSlur(s), false, s)
    assert.equal(redactSlurs(s), s)
  }
})

test('a plural or stretched spelling does not eat the next word', () => {
  for (const s of ['nigger', 'niggers', 'niggerRRR']) {
    for (const next of ['really', 'should', 'stop'])
      assert.equal(redactSlurs(s + ' ' + next), '[removed] ' + next)
  }
})
