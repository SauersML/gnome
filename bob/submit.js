import { isBanned, noteAbuse } from './bans.js'
import { enqueue, repeatedPaste } from './queue.js'
import { hasSlur } from './slurs.js'

export function submit(sql, prompt, { network, viewerId }, cursor, now = Date.now()) {
  if (isBanned(sql, network, now))
    return { status: 403, error: 'Posting from this network is temporarily disabled.' }
  const slur = hasSlur(prompt)
  const duplicate =
    !slur &&
    prompt.length >= 512 &&
    repeatedPaste(
      prompt,
      sql.exec('SELECT prompt,status FROM turns ORDER BY id DESC LIMIT 32').toArray(),
    )
  if (slur || duplicate) {
    noteAbuse(sql, network, viewerId, slur ? 'slur' : 'repeat', now)
    return slur
      ? { status: 422, error: 'Please remove slurs before sending.' }
      : { status: 429, error: 'That long message is already in the room.' }
  }
  return enqueue(sql, prompt, 'visitor-' + (network ?? 'unknown'), cursor, now, viewerId)
}
