import { hasSlur } from './slurs.js'

// Guest filtering never changes Bob's answer or its attachments.
export function publicTurn(turn) {
  if (!hasSlur(turn.prompt)) return turn
  if (turn.reply || turn.images)
    return { ...turn, status: 'done', prompt: '[Guest message hidden]' }
  return { id: turn.id, status: 'hidden', prompt: '', reply: '', images: 0 }
}

export function contextTurns(turns) {
  return turns.map(publicTurn)
    .filter(t => t.status !== 'hidden')
    .map(t => ({ prompt: t.prompt, ...(t.guestId ? { guest: t.guestId } : {}), reply: t.reply }))
}
