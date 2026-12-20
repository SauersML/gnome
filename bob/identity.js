// Only viewerId is public. Keep network in room storage and send cookie only
// as a Set-Cookie response header. A guest label is not an authentication token.
const NAME = '__Host-bob-guest'
const WEEK = 7 * 24 * 60 * 60
const encode = new TextEncoder()
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

function browserId(headers) {
  const matches = (headers.get('cookie') || '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(NAME + '='))
  if (matches.length !== 1) return null
  const value = matches[0].slice(NAME.length + 1)
  return /^[a-f0-9]{32}$/.test(value) ? value : null
}

function address(headers) {
  const ip = headers.get('cf-connecting-ip')?.trim()
  if (!ip || !/^[0-9a-f:.]+$/i.test(ip)) return null
  if (!ip.includes(':')) {
    const parts = ip.split('.')
    return parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && +p <= 255)
      ? ip
      : null
  }
  // Normalize alternate IPv6 spellings before deriving the private ban key.
  try {
    return new URL('https://[' + ip + ']/').hostname.slice(1, -1)
  } catch {
    return null
  }
}

export async function identity(request, secret) {
  if (!(secret instanceof Uint8Array) || secret.byteLength !== 32)
    throw new TypeError('Expected a 32-byte room secret')
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  async function tag(scope, value) {
    const signature = await crypto.subtle.sign('HMAC', key, encode.encode(scope + ':' + value))
    return hex(new Uint8Array(signature))
  }

  const existing = browserId(request.headers)
  const id = existing ?? hex(crypto.getRandomValues(new Uint8Array(16)))
  const ip = address(request.headers)
  const [guest, network] = await Promise.all([tag('guest', id), ip ? tag('network', ip) : null])
  const result = { viewerId: guest.slice(0, 8).toUpperCase(), network }
  if (!existing)
    result.cookie = NAME + '=' + id + '; Path=/; Max-Age=' + WEEK + '; Secure; HttpOnly; SameSite=Lax'
  return result
}
