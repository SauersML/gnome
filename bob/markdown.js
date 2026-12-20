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

// Only rendered, already-redacted Bob replies enter this cache.
const cache = new Map()
export function formatReply(turn) {
  if (!turn.reply || turn.status !== 'done') return turn
  try {
    if (!cache.has(turn.reply)) {
      if (cache.size >= 128) cache.delete(cache.keys().next().value)
      cache.set(turn.reply, md.render(turn.reply))
    }
    return { ...turn, replyHtml: cache.get(turn.reply) }
  } catch {
    return turn
  }
}
