// Only the private Worker gets the Linux executable. The cloud holds no GitHub login.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const target = new URL('./assemblome.bin', import.meta.url)
const expected = '3babe9fab45eeb925a36bdad44ba70c91c49ba1735229612dc92497b4bb05423'
const valid = (bytes) => createHash('sha256').update(bytes).digest('hex') === expected
if (!existsSync(target) || !valid(readFileSync(target))) {
  const bytes = execFileSync(
    'gh',
    [
      'release',
      'download',
      'v0.2.2',
      '-R',
      'SauersML/assemblome',
      '-p',
      'assemblome-linux-x86_64',
      '-O',
      '-',
    ],
    { maxBuffer: 8 * 1024 * 1024 },
  )
  if (!valid(bytes)) throw Error('Unexpected Assemblome release digest')
  writeFileSync(target, bytes, { mode: 0o600 })
}
