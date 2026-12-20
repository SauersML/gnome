// Match explicit slurs, not sentiment or general profanity. Keep original UTF-16
// positions so a match never changes the spelling of the surrounding text.
const substitutions = {
  0: 'o',
  1: 'i',
  3: 'e',
  4: 'a',
  5: 's',
  6: 'g',
  7: 't',
  9: 'g',
  '!': 'i',
  '@': 'a',
  $: 's',
  '|': 'i',
  а: 'a',
  е: 'e',
  і: 'i',
  ӏ: 'i',
  о: 'o',
  с: 'c',
  к: 'k',
  у: 'y',
  ѕ: 's',
  ԍ: 'g',
  п: 'n',
  α: 'a',
  ι: 'i',
  ο: 'o',
  κ: 'k',
  η: 'n',
  ɡ: 'g',
  ı: 'i',
  ɴ: 'n',
  ɢ: 'g',
  ʀ: 'r',
  ꜰ: 'f',
}
const letter = /[\p{L}\p{N}]/u
const mark = /\p{M}/u
// The double g is required to avoid Niger, Nigeria and related names.
// Anchor each match at the current offset. Only accept a whole word or a
// sequence of complete slurs, including those pasted together with no spaces.
const slur =
  /(?:n+[i*]+g{2,}(?:[e*]*r+|a+)|f+[a*]+g+(?:[o*]+t+)?|k+i+k+e+|c+h+i+n+k+|s+p+i+c+|w+e+t+b+a+c+k+|b+e+a+n+e+r+|r+a+g+h+e+a+d+|t+o+w+e+l+h+e+a+d+|t+r+a+n{2,}(?:y+|i+e+s+)|r+e+t+a+r+d+|d+y+k+e+)s*/y

function ranges(text, firstOnly) {
  const units = []
  let offset = 0,
    gap = true
  for (const raw of text) {
    const start = offset
    offset += raw.length
    const normalized = raw.charCodeAt(0) < 128 ? raw : raw.normalize('NFKD')
    for (const ch of normalized.toLowerCase()) {
      if (mark.test(ch)) continue
      const symbol = !letter.test(ch)
      const value = substitutions[ch] ?? ch
      if (!/^[a-z*]$/.test(value)) {
        gap = true
        continue
      }
      units.push({ start, end: offset, gap: gap || symbol, value })
      gap = symbol
    }
  }
  const key = units.map((unit) => unit.value).join('')
  const hits = []
  for (let i = 0; i < key.length; i++) {
    if (!units[i].gap) continue
    // Every initial letter is repeatable. Do not rescan overlapping runs
    // of a single spaced-out letter on long, deliberately noisy messages.
    if (i > 0 && units[i - 1].gap && key[i] === key[i - 1]) continue
    let cursor = i

    do {
      slur.lastIndex = cursor
      if (!slur.test(key)) break
      cursor = slur.lastIndex
      if (cursor < key.length && !units[cursor].gap) {
        // Don't consume the start of a following word as a repeated letter.
        let end = cursor
        while (end > i + 1 && (key[end - 1] === 's' || key[end - 1] === key[end - 2])) {
          end--
          if (units[end].gap) {
            cursor = end
            break
          }
        }
      }
      if (cursor === key.length || units[cursor].gap) {
        hits.push([units[i].start, units[cursor - 1].end])
        if (firstOnly) return hits
        i = cursor - 1
        break
      }
    } while (cursor < key.length)
  }
  return hits
}

export function hasSlur(text) {
  return typeof text === 'string' && ranges(text, true).length > 0
}

export function redactSlurs(text) {
  if (typeof text !== 'string') return text
  let out = '',
    start = 0
  for (const [left, right] of ranges(text, false)) {
    out += text.slice(start, left) + '[removed]'
    start = right
  }
  return out + text.slice(start)
}
