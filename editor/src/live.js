// 实时渲染：隐藏标记、排版段落、列表悬挂缩进、代码块……只处理可见区域
import { ViewPlugin, Decoration, WidgetType, EditorView } from '@codemirror/view'
import { EditorState, EditorSelection, Prec } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { IterMode } from '@lezer/common'
import { touches, isDragging, settled, engage, settle, engaged } from './active.js'
import { blocks } from './blocks.js'
import { renderMath, resolveSrc, post, ctx } from './env.js'

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

class Bullet extends WidgetType {
  constructor(kind, label) { super(); this.kind = kind; this.label = label }
  eq(o) { return o.kind === this.kind && o.label === this.label }
  toDOM() { const s = el('span', 'sj-marker sj-' + this.kind); s.append(el('span', '', this.label)); return s }
  ignoreEvent() { return false }
}
class Checkbox extends WidgetType {
  constructor(on) { super(); this.on = on }
  eq(o) { return o.on === this.on }
  toDOM(view) {
    const s = el('span', 'sj-marker sj-task' + (this.on ? ' sj-on' : '')), b = el('span', 'sj-box')
    b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', this.on)
    b.addEventListener('mousedown', e => {
      e.preventDefault()
      const line = view.state.doc.lineAt(view.posAtDOM(s)), m = /\[([ xX])\]/.exec(line.text)
      if (m) view.dispatch({ changes: { from: line.from + m.index + 1, to: line.from + m.index + 2, insert: m[1] === ' ' ? 'x' : ' ' }, userEvent: 'input' })
    })
    s.append(b); return s
  }
  ignoreEvent() { return true }
}
class Rule extends WidgetType { eq() { return true } toDOM() { return el('span', 'sj-hr') } ignoreEvent() { return false } }
class InlineMath extends WidgetType {
  constructor(tex) { super(); this.tex = tex }
  eq(o) { return o.tex === this.tex }
  toDOM(view) { const s = el('span', 'sj-imath'); renderMath(s, this.tex, false, () => view.requestMeasure()); return s }
  ignoreEvent() { return false }
}
class Image extends WidgetType {
  constructor(src, alt, solo, width) { super(); this.src = src; this.alt = alt; this.solo = solo; this.width = width }
  eq(o) { return o.src === this.src && o.alt === this.alt && o.solo === this.solo && o.width === this.width }
  toDOM(view) {
    const s = el('span', 'sj-image' + (this.solo ? ' sj-solo' : '')), i = el('img')
    i.alt = this.alt; i.referrerPolicy = 'no-referrer'; if (this.width) i.style.width = /^\d+$/.test(this.width) ? this.width + 'px' : this.width
    i.addEventListener('load', () => view.requestMeasure())
    i.addEventListener('error', () => { s.classList.add('sj-broken'); s.replaceChildren(el('span', '', this.alt || decodeURIComponentSafe(this.src.split('/').pop()) || '图片')); s.title = '找不到图片'; view.requestMeasure() })
    const url = resolveSrc(this.src)
    s.append(i); if (url) i.src = url; else queueMicrotask(() => i.dispatchEvent(new Event('error')))
    return s
  }
  ignoreEvent() { return false }
}
const decodeURIComponentSafe = s => { try { return decodeURIComponent(s) } catch { return s } }
class CodeHead extends WidgetType {
  constructor(lang, show) { super(); this.lang = lang; this.show = show }
  eq(o) { return o.lang === this.lang && o.show === this.show }
  toDOM(view) {
    const s = el('span', 'sj-code-head')
    if (this.show) s.append(el('span', 'sj-lang', this.lang))
    const b = el('button', 'sj-copy', '拷贝'); b.tabIndex = -1
    b.addEventListener('mousedown', e => {
      e.preventDefault()
      let n = syntaxTree(view.state).resolveInner(view.posAtDOM(s), -1)
      while (n && n.name !== 'FencedCode') n = n.parent
      n ??= syntaxTree(view.state).resolveInner(view.state.doc.lineAt(view.posAtDOM(s)).to, -1)
      while (n && n.name !== 'FencedCode') n = n.parent
      const parts = n ? n.getChildren('CodeText') : []
      if (!parts.length) return
      post('copy', { text: view.state.sliceDoc(parts[0].from, parts[parts.length - 1].to) })
      b.textContent = '已拷贝'; setTimeout(() => { b.textContent = '拷贝' }, 1200)
    })
    s.append(b); return s
  }
  ignoreEvent() { return true }
}
const alerts = { NOTE: '说明', TIP: '提示', IMPORTANT: '重要', WARNING: '注意', CAUTION: '警告' }
class AlertTitle extends WidgetType {
  constructor(k) { super(); this.k = k }
  eq(o) { return o.k === this.k }
  toDOM() { return el('span', 'sj-alert-title', alerts[this.k]) }
  ignoreEvent() { return false }
}

const styled = { StrongEmphasis: 'sj-strong', Emphasis: 'sj-em', Strikethrough: 'sj-del', Highlight: 'sj-mark', InlineCode: 'sj-code', Subscript: 'sj-sub', Superscript: 'sj-sup' }
const pairTags = { b: 'sj-strong', strong: 'sj-strong', i: 'sj-em', em: 'sj-em', u: 'sj-u', ins: 'sj-u', s: 'sj-del', del: 'sj-del', mark: 'sj-mark', kbd: 'sj-kbd', sub: 'sj-sub', sup: 'sj-sup', code: 'sj-code', small: 'sj-small', span: '', font: '', a: 'sj-link', center: '' }
const quoteRe = /^(?:\s{0,3}>[ \t]?)+/
const hidden = Decoration.replace({})
// 行内标记用 display:none 而非替换部件：部件会制造断行机会，让逗号句号跑到行首
const gone = Decoration.mark({ class: 'sj-gone' })
const faint = Decoration.mark({ class: 'sj-syntax' })

function build(view) {
  const { state } = view, { doc } = state, tree = syntaxTree(state)
  const deco = [], atomic = [], lines = new Map(), seen = new Set()
  const covered = blocks(state).filter(b => b.kind === 'table' || !touches(state, b.from, b.to))
  const sources = blocks(state).filter(b => b.kind !== 'table' && touches(state, b.from, b.to))
  const { from: vf, to: vt } = view.viewport

  const L = n => { let i = lines.get(n); if (!i) lines.set(n, i = { cls: new Set(), l: 0, q: 0, qx: 0, hide: null }); return i }
  const eachLine = (from, to, fn) => {
    const a = doc.lineAt(Math.max(from, vf)).number, b = doc.lineAt(Math.min(to, vt)).number
    for (let n = a; n <= b; n++) fn(doc.line(n), L(n), n)
  }
  const add = (from, to, d) => { if (to > from) deco.push(d.range(from, to)) }
  const hide = (from, to, d = gone) => {
    if (to > from && doc.lineAt(from).to >= to) deco.push(d.range(from, to))
  }
  const mark = (from, to, on) => on ? add(from, to, faint) : hide(from, to)
  const depth = (node, name) => { let d = 0; for (let p = node; p; p = p.parent) if (p.name === name) d++; return d }
  const sub = (a, b) => doc.sliceString(a, b)

  const visit = n => {
    const { name, from, to } = n
    const key = name + from + ':' + to
    if (seen.has(key)) return true
    seen.add(key)
    if (covered.some(b => from >= b.from && to <= b.to)) return false

    const h = /^(ATX|Setext)Heading(\d)$/.exec(name)
    if (h) {
      const line = doc.lineAt(from), on = touches(state, line.from, Math.max(line.to, to)), node = n.node
      eachLine(from, to, (_, i) => i.cls.add('sj-h sj-h' + h[2]))
      const marks = node.getChildren('HeaderMark')
      if (h[1] === 'ATX' && marks.length) {
        const m = marks[0], end = Math.min(m.to + (/^[ \t]+/.exec(sub(m.to, line.to))?.[0].length || 0), line.to)
        if (end > m.to || on) on ? add(m.from, end, Decoration.mark({ class: 'sj-hash sj-hash' + h[2] })) : hide(m.from, end)
        if (marks[1]) mark(marks[1].from - (sub(marks[1].from - 1, marks[1].from) === ' ' ? 1 : 0), marks[1].to, on)
      } else if (marks.length) {
        L(doc.lineAt(marks[0].from).number).cls = new Set(['sj-setext' + (on ? ' sj-on' : '')])
      }
      return true
    }
    if (styled[name] !== undefined) {
      const on = touches(state, from, to), kids = n.node.getChildren(name === 'InlineCode' ? 'CodeMark' : name === 'Highlight' ? 'HighlightMark' : name === 'Strikethrough' ? 'StrikethroughMark' : name + 'Mark')
      const marks = name === 'StrongEmphasis' || name === 'Emphasis' ? n.node.getChildren('EmphasisMark') : kids
      add(on ? from : marks[0]?.to ?? from, on ? to : marks[marks.length - 1]?.from ?? to, Decoration.mark({ class: styled[name] }))
      marks.forEach(m => mark(m.from, m.to, on))
      return name !== 'InlineCode'
    }
    switch (name) {
      case 'Link': {
        const marks = n.node.getChildren('LinkMark'), url = n.node.getChild('URL'), label = n.node.getChild('LinkLabel')
        if (marks.length < 2 || (!url && !label && !refs(state).has(sub(from + 1, to - 1).toLowerCase()))) return true
        const on = touches(state, from, to), a = marks[0].to, b = marks[1].from
        const href = url ? sub(url.from, url.to).replace(/^<|>$/g, '') : refs(state).get((label && label.to - label.from > 2 ? sub(label.from + 1, label.to - 1) : sub(a, b)).toLowerCase()) || ''
        if (b > a) {
          add(a, b, Decoration.mark({ class: 'sj-link', attributes: { 'data-href': href, title: href + '\n⌘ 点按打开' } }))
          mark(from, a, on); mark(b, to, on)
        }
        return true
      }
      case 'Autolink': { const on = touches(state, from, to); mark(from, from + 1, on); mark(to - 1, to, on); return true }
      case 'URL': {
        const p = n.node.parent?.name
        if (p !== 'Link' && p !== 'Image' && p !== 'LinkReference') add(from, to, Decoration.mark({ class: 'sj-link sj-url', attributes: { 'data-href': sub(from, to), title: '⌘ 点按打开' } }))
        return false
      }
      case 'Image': {
        const marks = n.node.getChildren('LinkMark'), url = n.node.getChild('URL'), label = n.node.getChild('LinkLabel')
        if (marks.length < 2) return true
        const alt = sub(marks[0].to, marks[1].from), src = url ? sub(url.from, url.to).replace(/^<|>$/g, '') : refs(state).get((label ? sub(label.from + 1, label.to - 1) : alt).toLowerCase())
        if (!src) return true
        const line = doc.lineAt(from), solo = sub(line.from, from).trim() === '' && sub(to, line.to).trim() === ''
        const w = Decoration.replace({ widget: new Image(src, alt, solo) })
        if (touches(state, from, to)) { add(from, to, faint); deco.push(Decoration.widget({ widget: new Image(src, alt, true), side: 1 }).range(to)) }
        else hide(from, to, w)
        return false
      }
      case 'InlineMath':
        if (touches(state, from, to)) add(from, to, Decoration.mark({ class: 'sj-tex' }))
        else hide(from, to, Decoration.replace({ widget: new InlineMath(sub(from + 1, to - 1)) }))
        return false
      case 'FootnoteRef': {
        const line = doc.lineAt(from), def = from === line.from && sub(to, to + 1) === ':'
        if (def) { L(line.number).cls.add('sj-footnote'); add(from, to + 1, Decoration.mark({ class: 'sj-fn-label' })) }
        else {
          const on = touches(state, from, to)
          add(from, to, Decoration.mark({ class: 'sj-fn', attributes: { 'data-href': '#fn:' + sub(from + 2, to - 1) } }))
          if (!on) { hide(from, from + 2); hide(to - 1, to) }
        }
        return false
      }
      case 'LinkReference': {
        const fn = /^\[\^[^\]]+\]:/.exec(sub(from, to))
        if (fn) { L(doc.lineAt(from).number).cls.add('sj-footnote'); add(from, from + fn[0].length, Decoration.mark({ class: 'sj-fn-label' })) }
        else eachLine(from, to, (_, i) => i.cls.add('sj-linkref'))
        return false
      }
      case 'Escape': if (!touches(state, from, to)) hide(from, from + 1); return false
      case 'HardBreak': return false
      case 'Comment': case 'CommentBlock': case 'ProcessingInstruction':
        add(from, to, Decoration.mark({ class: 'sj-comment' })); return false
      case 'Paragraph': case 'TableCell': htmlPairs(n.node); return true
      case 'HTMLBlock': eachLine(from, to, (_, i) => i.cls.add('sj-rawhtml')); return false
      case 'HorizontalRule': {
        const line = doc.lineAt(from)
        L(line.number).cls.add('sj-hr-line')
        touches(state, line.from, line.to) ? add(from, to, faint) : hide(from, to, Decoration.replace({ widget: new Rule() }))
        return false
      }
      case 'FrontMatter':
        eachLine(from, to, (ln, i) => {
          i.cls.add('sj-fm'); if (ln.from === from) i.cls.add('sj-first'); if (ln.to >= to) i.cls.add('sj-last')
          const m = /^([\w\-. \u4e00-\u9fff]+):/.exec(ln.text)
          if (m) add(ln.from, ln.from + m[0].length, Decoration.mark({ class: 'sj-fm-key' }))
          else if (/^(---|\.\.\.)\s*$/.test(ln.text)) add(ln.from, ln.to, faint)
        })
        return false
      case 'Blockquote': {
        const q = depth(n.node, 'Blockquote'), node = n.node
        const first = doc.lineAt(from), al = /\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(first.text)
        let kind = al && q === 1 ? al[1].toUpperCase() : null
        eachLine(from, to, (_, i) => { i.q = q; i.qx = depth(node, 'ListItem'); if (kind) i.cls.add('sj-alert sj-alert-' + kind.toLowerCase()) })
        if (kind) {
          const a = first.from + al.index
          if (!touches(state, first.from, first.to)) hide(a, first.to, Decoration.replace({ widget: new AlertTitle(kind) }))
        }
        return true
      }
      case 'QuoteMark': {
        const e = /[ \t]/.test(sub(to, to + 1)) ? to + 1 : to
        hide(from, e, hidden); atomic.push(hidden.range(from, e)); return false
      }
      case 'ListItem': {
        const node = n.node, d = depth(node, 'ListItem'), m = node.getChild('ListMark')
        if (!m) return true
        const first = doc.lineAt(from), quoted = depth(node, 'Blockquote') > 0
        const after = sub(m.to, m.to + 1)
        const col = m.to - first.from + 1
        eachLine(from, to, (ln, i) => {
          i.l = d
          if (ln.number === first.number) return
          const pre = quoted ? quoteRe.exec(ln.text)?.[0].length || 0 : 0
          const ws = /^[ \t]*/.exec(ln.text.slice(pre))[0].length
          i.hide = [ln.from + pre, ln.from + Math.max(pre, Math.min(pre + ws, col))]
        })
        if (!/[ \t]/.test(after) || m.from < vf) return true
        const lead = sub(first.from, m.from), wsLen = /[ \t]*$/.exec(lead)[0].length
        let end = m.to + 1
        const task = node.getChild('Task')?.getChild('TaskMarker')
        let w
        if (task) {
          const on = /x/i.test(sub(task.from, task.to))
          end = Math.min(task.to + 1, first.to); w = new Checkbox(on)
          if (on) add(end, first.to, Decoration.mark({ class: 'sj-done' }))
        } else {
          const label = sub(m.from, m.to)
          w = /\d/.test(label) ? new Bullet('ordered', label.replace(')', '.')) : new Bullet('bullet' + ((d - 1) % 3 + 1), '')
        }
        const info = L(first.number)
        info.item = true; info.hide = null
        const start = m.from - (/^[ \t>]*$/.test(lead) ? wsLen : 0)
        hide(start, end, Decoration.replace({ widget: w })); atomic.push(hidden.range(start, end))
        return true
      }
      case 'FencedCode': {
        const node = n.node, marks = node.getChildren('CodeMark'), info = node.getChild('CodeInfo')
        const on = touches(state, from, to), a = doc.lineAt(from), b = doc.lineAt(to)
        const closed = marks.length > 1
        eachLine(from, to, (ln, i) => {
          i.cls.add('sj-pre')
          if (ln.number === a.number) i.cls.add('sj-first sj-fence')
          else if (closed && ln.number === b.number) i.cls.add('sj-last sj-fence')
          if (!closed && ln.number === b.number) i.cls.add('sj-last')
        })
        mark(from, a.to, on)
        if (closed) mark(marks[marks.length - 1].from, marks[marks.length - 1].to, on)
        deco.push(Decoration.widget({ widget: new CodeHead(info ? sub(info.from, info.to).split(/\s/)[0] : '', !on), side: 1 }).range(a.to))
        return false
      }
      case 'CodeBlock': {
        const a = doc.lineAt(from), b = doc.lineAt(to)
        eachLine(from, to, (ln, i) => { i.cls.add('sj-pre sj-indented'); if (ln.number === a.number) i.cls.add('sj-first'); if (ln.number === b.number) i.cls.add('sj-last'); if (/^ {4}/.test(ln.text) && !i.l && !i.q) i.hide = [ln.from, ln.from + 4] })
        return false
      }
    }
    return true
  }

  function htmlPairs(p) {
    const stack = []
    for (let c = p.firstChild; c; c = c.nextSibling) {
      if (c.name !== 'HTMLTag') continue
      const text = sub(c.from, c.to), m = /^<(\/?)([a-z][\w-]*)/i.exec(text)
      if (!m) continue
      const tag = m[2].toLowerCase()
      if (tag === 'br') { if (!touches(state, c.from, c.to)) hide(c.from, c.to); else add(c.from, c.to, faint); continue }
      if (tag === 'img') {
        const get = k => new RegExp(`\\b${k}\\s*=\\s*["']?([^"'\\s>]+)`, 'i').exec(text)?.[1]
        const src = get('src')
        if (src && !touches(state, c.from, c.to)) hide(c.from, c.to, Decoration.replace({ widget: new Image(src, /\balt\s*=\s*["']([^"']*)/i.exec(text)?.[1] || '', false, get('width')) }))
        else add(c.from, c.to, faint)
        continue
      }
      if (pairTags[tag] === undefined) { add(c.from, c.to, faint); continue }
      if (!m[1]) { stack.push([tag, c, text]); continue }
      let i = stack.length - 1; while (i >= 0 && stack[i][0] !== tag) i--
      if (i < 0) continue
      const [, open, otext] = stack[i]; stack.length = i
      const on = touches(state, open.from, c.to)
      const href = tag === 'a' && /href\s*=\s*["']([^"']*)/i.exec(otext)?.[1]
      if (pairTags[tag]) add(open.to, c.from, Decoration.mark({ class: pairTags[tag], attributes: href ? { 'data-href': href, title: href + '\n⌘ 点按打开' } : undefined }))
      mark(open.from, open.to, on); mark(c.from, c.to, on)
    }
  }

  tree.iterate({ from: vf, to: vt, mode: IterMode.IgnoreMounts, enter: visit })

  for (const s of sources) eachLine(s.from, s.to, (ln, i) => {
    i.cls.add('sj-pre'); i.cls.delete('sj-fence')
    if (ln.from === s.from) i.cls.add('sj-first'); if (ln.to >= s.to) i.cls.add('sj-last')
  })

  for (let n = doc.lineAt(vf).number, end = doc.lineAt(vt).number; n <= end; n++) {
    const ln = doc.line(n), i = lines.get(n)
    if (i?.hide && !i.item) { hide(i.hide[0], i.hide[1], hidden); if (i.hide[1] > i.hide[0]) atomic.push(hidden.range(...i.hide)) }
    const cls = i ? [...i.cls] : []
    const code = cls.some(c => /sj-(pre|fm)/.test(c))
    if (!code && !i?.item && !ln.text.replace(i?.q ? quoteRe : '', '').trim()) { cls.push('sj-blank'); if (n > 1 && /^\s{0,3}#{1,6}\s/.test(doc.line(n - 1).text)) cls.push('sj-tight') }
    if (i?.item) cls.push('sj-li')
    if (i?.q) cls.push('sj-quote' + (i.q > 1 ? ' sj-q2' : ''))
    if (i && (i.l || i.q)) cls.push('sj-in')
    if (!cls.length && !i?.l) continue
    const spec = { class: cls.join(' ') }
    if (i && (i.l || i.q)) spec.attributes = { style: `--l:${i.l};--q:${i.q};--qx:${i.qx}` }
    deco.push(Decoration.line(spec).range(ln.from))
  }
  return { deco: Decoration.set(deco, true), atomic: Decoration.set(atomic, true) }
}

const refCache = new WeakMap()
function refs(state) {
  let m = refCache.get(state.doc)
  if (m) return m
  m = new Map()
  for (let i = 1, n = Math.min(state.doc.lines, 20000); i <= n; i++) {
    const r = /^\s{0,3}\[(?!\^)([^\]]+)\]:\s*<?([^\s>]+)>?/.exec(state.doc.line(i).text)
    if (r) m.set(r[1].toLowerCase(), r[2])
  }
  refCache.set(state.doc, m)
  return m
}

const plugin = ViewPlugin.fromClass(class {
  constructor(view) { Object.assign(this, build(view)) }
  update(u) {
    const tree = syntaxTree(u.state) !== syntaxTree(u.startState), tr = u.transactions
    if (u.docChanged || u.viewportChanged || tree || tr.some(settled) || (u.selectionSet && !tr.some(isDragging))) Object.assign(this, build(u.view))
  }
}, {
  decorations: p => p.deco,
  provide: p => EditorView.atomicRanges.of(v => v.plugin(p)?.atomic || Decoration.none),
})

// 列表 / 引用行首被隐藏的前缀长度
export function prefixLength(state, line) {
  const m = /^(?:\s{0,3}>[ \t]?)*(?:\s*(?:[-*+]|\d{1,9}[.)])[ \t](?:\[[ xX]\][ \t])?)?/.exec(line.text)
  if (!m || !m[0].trim()) return 0
  for (let n = syntaxTree(state).resolveInner(line.from + m[0].search(/\S/), 1); n; n = n.parent) {
    if (/Code|MathBlock|FrontMatter|HTMLBlock|Table/.test(n.name)) return 0
    if (/ListItem|Blockquote/.test(n.name)) return m[0].length
  }
  return 0
}

// 光标不要停在圆点左边
const skipPrefix = EditorState.transactionFilter.of(tr => {
  if (!tr.selection || tr.docChanged || !tr.isUserEvent('select')) return tr
  const r = tr.newSelection.main
  if (!r.empty || tr.newSelection.ranges.length > 1) return tr
  const line = tr.newDoc.lineAt(r.head)
  if (r.head !== line.from) return tr
  const len = prefixLength(tr.startState, line)
  return len ? [tr, { selection: EditorSelection.cursor(line.from + len), sequential: true }] : tr
})

const mouse = ViewPlugin.fromClass(class {
  constructor(view) {
    this.up = () => setTimeout(() => view.dispatch({ effects: settle.of(null) }), 0)
    this.key = e => document.documentElement.classList.toggle('sj-cmd', e.metaKey)
    addEventListener('mouseup', this.up); addEventListener('keydown', this.key, true); addEventListener('keyup', this.key, true); addEventListener('blur', this.key)
  }
  destroy() { removeEventListener('mouseup', this.up); removeEventListener('keydown', this.key, true); removeEventListener('keyup', this.key, true); removeEventListener('blur', this.key) }
})

const engageOn = EditorView.updateListener.of(u => {
  const on = u.state.field(engaged)
  if (!on && u.view.hasFocus && u.transactions.some(t => (ctx.gesture && t.isUserEvent('select')) || t.isUserEvent('input') || t.isUserEvent('delete'))) queueMicrotask(() => u.view.dispatch({ effects: engage.of(true) }))
})

export function followLink(view, href) {
  if (href.startsWith('#')) {
    const fn = /^#fn:(.+)/.exec(href)
    if (fn) {
      const i = view.state.doc.toString().indexOf(`[^${fn[1]}]:`)
      if (i >= 0) view.dispatch({ selection: { anchor: i }, effects: EditorView.scrollIntoView(i, { y: 'center' }) })
      return
    }
    ctx.gotoAnchor?.(decodeURIComponentSafe(href.slice(1))); return
  }
  post('open', { href })
}

const links = Prec.high(EditorView.domEventHandlers({
  mousedown(e, view) {
    const a = e.target.closest?.('[data-href]')
    if (a && e.metaKey && e.button === 0) { e.preventDefault(); followLink(view, a.dataset.href); return true }
    const img = e.target.closest?.('.sj-image, .sj-imath')
    if (img && e.button === 0 && !e.shiftKey) {
      const pos = view.posAtDOM(img)
      e.preventDefault(); view.focus()
      view.dispatch({ selection: { anchor: Math.min(pos + 1, view.state.doc.length) }, userEvent: 'select' })
      return true
    }
  },
}))

export const livePreview = [plugin, skipPrefix, mouse, links]
export const engagement = [engaged, engageOn, EditorView.domEventObservers({
  // 重新聚焦时系统会自行挪动选区，只有真实的按键 / 点按才算开始编辑
  keydown(e) { if (!e.metaKey) ctx.gesture = true },
  mousedown() { ctx.gesture = true },
}), EditorView.domEventHandlers({
  blur(e, view) { ctx.wasEngaged = view.state.field(engaged); if (!ctx.keepEngaged) queueMicrotask(() => { if (!view.hasFocus && !ctx.keepEngaged) view.dispatch({ effects: engage.of(false) }) }) },
  focus(e, view) { if (ctx.wasEngaged) queueMicrotask(() => view.dispatch({ effects: engage.of(true) })) },
})]
