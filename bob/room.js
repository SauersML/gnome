export const MAX_PROMPT = 1600
// Preserve Bob's exact text. Guest input has its own normalization below.
export function replyText(text) {
  return typeof text === 'string' && text.trim() ? text : ''
}

export function visible(text, max) {
  if (typeof text !== 'string' || text.length > max) return ''
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim()
}

export async function readJSON(request, limit) {
  if (Number(request.headers.get('content-length')) > limit || !request.body)
    throw Error('Invalid body')
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let n = 0,
    data = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    n += value.length
    if (n > limit) {
      await reader.cancel()
      throw Error('Request too large')
    }
    data += decoder.decode(value, { stream: true })
  }
  return JSON.parse(data + decoder.decode())
}

export function accepts(request) {
  return (
    request.method === 'POST' &&
    request.headers.get('origin') === 'https://gnome.science' &&
    request.headers.get('content-type')?.split(';')[0] === 'application/json'
  )
}

export function recent(messages) {
  const turns = []
  let left = 20000
  for (const item of [...messages].reverse()) {
    const n = item.prompt.length + item.reply.length
    if (left < n) break
    left -= n
    turns.unshift({ prompt: item.prompt, ...(item.guest ? { guest: item.guest } : {}), reply: item.reply })
  }
  return turns
}
