import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { crc32, inflateSync } from 'node:zlib'
import { pngBytes } from '../runner/artifacts.js'
import { imageHint } from '../runner/prompt.js'

const draw = createRequire(import.meta.url)('../runner/draw.txt')

// Verify the same PNG bytes that the room serves, including actual pixel colors.
function decode(png) {
  assert.ok(png.length <= 524288)
  assert.deepEqual(pngBytes(png.toString('base64')), new Uint8Array(png))
  assert.equal(png.readUInt32BE(16), 512)
  assert.equal(png.readUInt32BE(20), 512)
  const data = []
  for (let offset = 8; offset < png.length; ) {
    const end = offset + 8 + png.readUInt32BE(offset)
    assert.equal(crc32(png.subarray(offset + 4, end)), png.readUInt32BE(end))
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT')
      data.push(png.subarray(offset + 8, end))
    offset = end + 4
  }
  const bytes = inflateSync(Buffer.concat(data))
  const stride = 512 * 3 + 1
  assert.equal(bytes.length, 512 * stride)
  for (let y = 0; y < 512; y++) assert.equal(bytes[y * stride], 0)
  return (x, y) => bytes.toString('hex', stride * y + 1 + 3 * x, stride * y + 4 + 3 * x)
}

test('flower request enables a real inline raster drawing', () => {
  const hint = imageHint('can you show me a picture of a flower?')
  assert.match(hint, /"ring"/)
  const scene = draw.scene(
    JSON.stringify({
      caption: 'A daisy',
      background: '#e3f7ff',
      shapes: [
        ['line', 256, 200, 256, 512, 12, '#168432'],
        ['ellipse', 300, 350, 60, 18, -30, '#338844'],
        ['ring', 256, 200, 70, 57, 19, 10, 0, '#ff5599'],
        ['circle', 256, 200, 47, '#f8c040'],
      ],
    }),
  )
  assert.equal(scene.caption, 'A daisy')
  const pixel = decode(scene.png)
  assert.equal(pixel(256, 200), 'f8c040')
  assert.equal(pixel(326, 200), 'ff5599')
  assert.equal(pixel(256, 480), '168432')
  assert.equal(pixel(300, 350), '338844')
  assert.equal(pixel(0, 0), 'e3f7ff')
})

test('face request supports a robot illustration and common shape variations', () => {
  const hint = imageHint('Send Me A Pic Of Ur Face')
  assert.match(hint, /robot avatar/)
  const doc = {
    caption: 'An illustrated face',
    background: '#fff',
    shapes: [
      ['rect', 80, 80, 352, 352, '#111'],
      ['line', 256, 80, 256, 42, '#111', 6],
      { type: 'circle', cx: 256, cy: 42, r: 18, fill: [255, 0, 0] },
      ['ellipse', 170, 215, 30, 42, '#aaff00'],
      ['ellipse', 342, 215, 30, 42, '#aaff00'],
      ['line', 171, 323, 341, 323, 9, 'ffffff'],
    ],
  }
  const scene = draw.scene('```json\n' + JSON.stringify(doc) + '\n```')
  const pixel = decode(scene.png)
  assert.equal(pixel(170, 215), 'aaff00')
  assert.equal(pixel(342, 215), 'aaff00')
  assert.equal(pixel(256, 323), 'ffffff')
  assert.equal(pixel(256, 42), 'ff0000')
  assert.equal(pixel(256, 260), '111111')
})

test('visual follow-ups use recent context without affecting ordinary greetings', () => {
  const history = [{ prompt: 'send me a pic' }]
  for (const request of ['send it again', 'make it blue', 'another one'])
    assert.ok(imageHint(request, history))
  for (const request of ['sup bob', 'hi', 'who are you', 'do you like flowers?'])
    assert.equal(imageHint(request, history), '')
  assert.equal(imageHint('another one'), '')
  for (const request of ['selfie please', 'show ur face', 'send a photo', 'what do u look like?'])
    assert.ok(imageHint(request))
})

test('untrusted drawing data cannot supply executable markup or unbounded work', () => {
  for (const shape of [
    ['script', 'alert(0)'],
    ['circle', 0, 0, 1e12, '#eee'],
    ['line', 0, 0, 512, 512, 1e8, '#fff'],
    ['rect', 2, 2, 4, 4, 'url(https://example.com)'],
    ['circle', -500, -500, 1, '#000'],
    ['ring', 256, 256, 50, 10, 10, 100000, 0, '#fff'],
    ['ring', 256, 256, 5, 512, 512, 32, 0, '#fff'],
  ])
    assert.equal(draw.scene(JSON.stringify({ shapes: [shape] })), null)
  for (const input of ['<svg/>', 'Hello', '{}', 'a'.repeat(20001), null])
    assert.equal(draw.scene(input), null)
})

test('beaver drawing accepts alpha colors and composites them over prior layers', () => {
  const scene = draw.scene(JSON.stringify({background:'#000',shapes:[
    ['circle',256,256,30,'#e9456022'], ['rect',0,0,10,10,'#fffa'],
  ]}))
  const pixel=decode(scene.png)
  assert.equal(pixel(256,256),'1f090d')
  assert.equal(pixel(3,3),'aaaaaa')
})
