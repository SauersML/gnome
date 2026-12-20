import MarkdownIt from 'markdown-it'

const md = new MarkdownIt({ html: false, breaks: true, linkify: true })
md.validateLink = (url) => /^https?:\/\//i.test(url)
md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i].content)
md.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
  tokens[i].attrSet('rel', 'noopener noreferrer')
  tokens[i].attrSet('target', '_blank')
  return renderer.renderToken(tokens, i, options)
}
for (const tag of ['td', 'th']) md.renderer.rules[tag + '_open'] = () => '<' + tag + '>'

// Separate complete scene objects from prose. Only the escaped JSON is sent
// to the canvas renderer. Unknown or malformed data stays readable as text.
function renderReply(text) {
  if (!text.includes('"shapes"')) return md.render(text)
  let html = '', from = 0, count = 0
  const starts = /\{\s*"(?:caption|shapes|background)"\s*:/g
  for (let match; count < 8 && (match = starts.exec(text));) {
    let depth = 0, quoted = false
    const start = match.index
    let end = start
    for (; end < text.length; end++) {
      const c = text[end]
      if (quoted && c === '\\') { end++; continue }
      if (c === '"') quoted = !quoted
      if (quoted) continue
      if (c === '{') depth++
      if (c === '}' && --depth === 0) break
    }
    if (depth) break
    starts.lastIndex = ++end
    const json = text.slice(start, end)
    let obj
    try { obj = JSON.parse(json) } catch { continue }
    if (!Array.isArray(obj.shapes) || !obj.shapes.length || obj.shapes.length > 64) continue
    let before = text.slice(from, start)
    const fence = before.match(/(?:^|\n)[ \t]*(```|~~~)(?:json)?\s*$/i)
    if (fence) {
      const close = text.slice(end).match(/^\s*(```|~~~)/)
      if (close?.[1] === fence[1]) {
        before = before.slice(0, fence.index)
        end += close[0].length
      }
    }
    html += md.render(before) + '<pre class="bob-scene">' + md.utils.escapeHtml(json) + '</pre>'
    from = end
    count++
  }
  return html + md.render(text.slice(from))
}


const cache = new Map()
export function formatReply(turn) {
  if (!turn.reply || !['done', 'ban', 'undecided'].includes(turn.status)) return turn
  try {
    if (!cache.has(turn.reply)) {
      if (cache.size >= 128) cache.delete(cache.keys().next().value)
      cache.set(turn.reply, renderReply(turn.reply))
    }
    return { ...turn, replyHtml: cache.get(turn.reply) }
  } catch {
    return turn
  }
}
