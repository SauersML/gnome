// Public chat only receives categories and states. Never pass through tool
// titles, paths, arguments, IDs, output, or model-generated status text.
const kinds = new Set([
  'read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'other', 'draw', 'ban_ip',
])
const states = new Set(['pending', 'in_progress', 'completed', 'failed'])

export function publicCalls(raw, final = false) {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 32).map((call) => {
    const kind = kinds.has(call?.kind) ? call.kind : 'other'
    let status = states.has(call?.status) ? call.status : 'called'
    if (final && (status === 'pending' || status === 'in_progress')) status = 'called'
    return { kind, status }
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
