import { hasSlur, redactSlurs } from './slurs.js'

// Keep the ID so polling and pagination can move past a hidden post. Never
// serialize its content, including a reply that may quote the original.
export function publicTurn(turn) {
  if (hasSlur(turn.prompt))
    return { id: turn.id, status: 'hidden', prompt: '', reply: '', images: 0 }
  return { ...turn, reply: redactSlurs(turn.reply || '') }
}

export function contextTurns(turns) {
  return turns
    .filter((t) => !hasSlur(t.prompt))
    .map((t) => ({ prompt: t.prompt, reply: redactSlurs(t.reply) }))
}
