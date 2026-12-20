// Strip secrets before results cross the service boundary. Never pass through
// arguments, unrestricted tool metadata, or hidden reasoning.
function excerpt(text, alias) {
  if (typeof text !== 'string' || (alias && text.includes(alias))) return ''
  if (/PRIVATE KEY|auth-secrets|authorization:|bearer\s|(?:token|secret|password|api[_-]?key|cookie)['"]?\s*[:=]|\.bob\//i.test(text))
    return '[Sensitive output hidden]'
  return text.slice(0, 1800)
    .replace(/\x1b\[[0-9;]*m/g,'')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[a-f0-9]{0,4}:){2,7}[a-f0-9]{0,4}/gi,'[address]')
    .replace(/[A-Za-z0-9_+./=-]{32,}/g,'[redacted]').trim()
}
const kinds = new Set([
  'read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'other', 'draw', 'ban_ip',
])
const states = new Set(['pending', 'in_progress', 'completed', 'failed'])

export function publicCalls(raw, final = false, alias) {
  if (!Array.isArray(raw)) return []
  let left = 5000
  return raw.slice(0, 32).map((call) => {
    const kind = kinds.has(call?.kind) ? call.kind : 'other'
    let status = states.has(call?.status) ? call.status : 'called'
    if (final && (status === 'pending' || status === 'in_progress')) status = 'called'
    if (kind === 'ban_ip' && final && typeof call.guestId === 'string' && /^[A-F0-9]{8}$/.test(call.guestId))
      return { kind, status, guestId: call.guestId }
    const output = ['execute','read','search','edit','move','delete','fetch','other'].includes(kind)
      ? excerpt(call?.output, alias).slice(0, left) : ''
    left -= output.length
    return output ? { kind, status, output } : { kind, status }
  })
}

export function storedCalls(value) {
  try {
    return publicCalls(JSON.parse(value), true)
  } catch {
    return []
  }
}

export function attachActivity(turns, activity) {
  const turn = turns.find((t) => t.id === activity?.id && t.status === 'submitted')
  if (turn) turn.calls = publicCalls(activity.calls)
}
