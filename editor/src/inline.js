// 把一小段行内 Markdown 渲染成 DOM（表格单元格、大纲标题用）
import { ctx, resolveSrc, renderMath } from './env.js'

const wrap = { StrongEmphasis: 'strong', Emphasis: 'em', Strikethrough: 'del', Highlight: 'mark', Subscript: 'sub', Superscript: 'sup' }
const entity = s => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value }

export function renderInline(text) {
  const frag = document.createDocumentFragment()
  const { parser } = ctx
  const name = e => parser.nodeSet.types[e.type]?.name
  const walk = (els, from, to, out) => {
    let pos = from
    const plain = end => { if (end > pos) out.append(text.slice(pos, end)) }
    for (const e of els) {
      if (e.from < from || e.to > to) continue
      plain(e.from); pos = e.to
      const n = name(e), kids = e.children || []
      if (wrap[n]) { const d = document.createElement(wrap[n]); walk(kids, e.from, e.to, d); out.append(d) }
      else if (n === 'InlineCode') {
        const d = document.createElement('code')
        d.textContent = text.slice(kids[0].to, kids[kids.length - 1].from).replace(/\\\|/g, '|'); out.append(d)
      } else if (n === 'Link' || n === 'Image') {
        const marks = kids.filter(k => name(k) === 'LinkMark'), url = kids.find(k => name(k) === 'URL')
        const href = url ? text.slice(url.from, url.to).replace(/^<|>$/g, '') : ''
        if (marks.length < 2) { out.append(text.slice(e.from, e.to)); continue }
        if (n === 'Image') {
          const i = document.createElement('img'); i.alt = text.slice(marks[0].to, marks[1].from); i.src = resolveSrc(href); out.append(i)
        } else {
          const a = document.createElement('a'); a.dataset.href = href; a.className = 'sj-link'
          walk(kids, marks[0].to, marks[1].from, a); out.append(a)
        }
      } else if (n === 'URL' || n === 'Autolink') {
        const a = document.createElement('a'); a.className = 'sj-link'
        a.textContent = a.dataset.href = text.slice(e.from, e.to).replace(/^<|>$/g, ''); out.append(a)
      } else if (n === 'InlineMath') {
        const s = document.createElement('span'); renderMath(s, text.slice(e.from + 1, e.to - 1).replace(/\\\|/g, '|'), false); out.append(s)
      } else if (n === 'FootnoteRef') {
        const s = document.createElement('sup'); s.textContent = text.slice(e.from + 2, e.to - 1); out.append(s)
      } else if (n === 'Escape') out.append(text.slice(e.from + 1, e.to))
      else if (n === 'Entity') out.append(entity(text.slice(e.from, e.to)))
      else if (n === 'HTMLTag') { if (/^<br/i.test(text.slice(e.from, e.to))) out.append(document.createElement('br')) }
      else if (/Mark$|^Comment$/.test(n)) { /* 隐藏标记 */ }
      else out.append(text.slice(e.from, e.to))
    }
    plain(to)
  }
  walk(parser.parseInline(text, 0), 0, text.length, frag)
  return frag
}
