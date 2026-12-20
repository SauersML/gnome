const origin = 'https://api.us-east.bob.ibm.com'
const tarball = 'https://registry.npmjs.org/@ibm/bob/-/bob-2.1.0.tgz'
export const endpoints = Object.freeze({
  install: tarball,
  info: origin + '/inference/v1/model/info',
  chat: origin + '/inference/v1/chat/completions',
  profile: origin + '/admin/v1/profile',
})

// Match the whole URL. The profile request can only originate in the broker.
export function destination(req, alias) {
  if (req.method === 'GET' && req.url === endpoints.install) return 'install'
  if (!alias || req.headers.get('authorization') !== 'Bearer ' + alias) return null
  if (req.method === 'GET' && req.url === endpoints.info) return 'info'
  if (req.method === 'POST' && req.url === endpoints.chat) return 'chat'
  return null
}

export function active(value, margin = 100) {
  try {
    const session = JSON.parse(value)
    return (
      typeof session.token === 'string' &&
      session.token.length > 0 &&
      Number.isFinite(session.until) &&
      session.until > Date.now() / 1000 + margin
    )
  } catch {
    return false
  }
}
