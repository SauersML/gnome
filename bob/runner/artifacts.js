// Bytes from the container are untrusted. Only a narrow raster PNG subset
// can enter the room. Never publish guest paths, URLs, SVG or HTML.
export function pngBytes(value) {
  if (typeof value !== 'string' || value.length > 700000) return null
  try {
    const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
    if (bytes.length < 57 || bytes.length > 524288) return null
    const view = new DataView(bytes.buffer)
    if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return null
    if (![view.getUint32(16), view.getUint32(20)].every((n) => n > 0 && n <= 1280)) return null
    if (bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] || bytes[27] || bytes[28])
      return null
    let pos = 8,
      data = false
    const out = bytes.slice()
    let used = 8
    while (pos + 12 <= bytes.length) {
      const size = view.getUint32(pos),
        end = pos + 12 + size
      if (end > bytes.length) return null
      const name = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8))
      if (pos === 8 && (name !== 'IHDR' || size !== 13)) return null
      if (name === 'IHDR' && pos !== 8) return null
      if (name === 'IDAT' && size) data = true
      if (['IHDR', 'IDAT', 'IEND'].includes(name)) {
        out.set(bytes.subarray(pos, end), used)
        used += end - pos
      } else if (!/^[a-z][A-Za-z]{3}$/.test(name)) return null
      if (name === 'IEND')
        return data && size === 0 && end === bytes.length ? out.slice(0, used) : null
      pos = end
    }
  } catch {}
  return null
}

export function snapshot(files) {
  if (!Array.isArray(files) || files.length > 64) return null
  let bytes = 0
  for (const f of files) {
    if (
      typeof f.name !== 'string' ||
      !/^[a-zA-Z0-9_-][a-zA-Z0-9_. -]{0,99}$/.test(f.name) ||
      typeof f.data !== 'string' ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(f.data)
    )
      return null
    bytes += f.data.length
    if (bytes > 1400000) return null
  }
  return files.map(({ name, data }) => ({ name, data }))
}
