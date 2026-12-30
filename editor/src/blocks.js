// 块级渲染：表格、公式、Mermaid、HTML
import { StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { syntaxTree, ensureSyntaxTree } from '@codemirror/language'
import { IterMode } from '@lezer/common'
import DOMPurify from 'dompurify'
import { touches, isDragging, settled } from './active.js'
import { TableWidget, parseTable, focusCell, splitRow, cellEdit } from './table.js'
import { renderMath, renderMermaid, resolveSrc, post } from './env.js'

const enterSource = (dom, view) => dom.addEventListener('mousedown', e => {
  const a = e.target.closest?.('a[href]')
  if (a) { e.preventDefault(); if (e.metaKey || e.ctrlKey) return post('open', { href: a.getAttribute('href') }) }
  if (e.button !== 0 || e.target.closest?.('summary')) return
  e.preventDefault()
  const pos = view.posAtDOM(dom)
  view.focus()
  view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + (+dom.dataset.skip || 0)) } })
})

class MathWidget extends WidgetType {
  constructor(tex, preview) { super(); this.tex = tex; this.preview = preview }
  eq(o) { return o.tex === this.tex && o.preview === this.preview }
  get estimatedHeight() { return 72 }
  ignoreEvent() { return true }
  toDOM(view) {
    const d = document.createElement('div')
    d.className = 'sj-math' + (this.preview ? ' sj-preview' : '')
    if (!this.tex.trim()) { d.textContent = '空公式'; d.classList.add('sj-empty') }
    else renderMath(d, this.tex, true, () => view.requestMeasure())
    if (!this.preview) { d.dataset.skip = 2; enterSource(d, view) }
    return d
  }
}

const heights = new Map()
class MermaidWidget extends WidgetType {
  constructor(code, preview, dark) { super(); this.code = code; this.preview = preview; this.dark = dark }
  eq(o) { return o.code === this.code && o.preview === this.preview && o.dark === this.dark }
  get estimatedHeight() { return heights.get(this.code) || 260 }
  ignoreEvent() { return true }
  toDOM(view) {
    const d = document.createElement('div')
    d.className = 'sj-mermaid' + (this.preview ? ' sj-preview' : '')
    d.style.minHeight = (heights.get(this.code) || 60) + 'px'
    this.draw(d, view)
    if (!this.preview) { d.dataset.skip = 3; enterSource(d, view) }
    return d
  }
  updateDOM(d, view) {
    if (!d.classList?.contains('sj-mermaid') || !this.preview || !d.classList.contains('sj-preview')) return false
    this.draw(d, view); return true
  }
  draw(d, view) {
    d.sjCode = this.code
    renderMermaid(this.code).then(svg => {
      if (d.sjCode !== this.code) return
      d.innerHTML = svg; d.classList.remove('sj-error'); d.style.minHeight = ''
      heights.set(this.code, d.offsetHeight); view.requestMeasure()
    }, err => {
      if (d.sjCode !== this.code) return
      d.style.minHeight = ''; d.classList.add('sj-error')
      d.textContent = '图表语法有误：' + String(err?.message || err).split('\n')[0]; view.requestMeasure()
    })
  }
}

class HtmlWidget extends WidgetType {
  constructor(html) { super(); this.html = html }
  eq(o) { return o.html === this.html }
  ignoreEvent() { return true }
  toDOM(view) {
    const d = document.createElement('div')
    d.className = 'sj-html'
    d.append(sanitize(this.html))
    d.querySelectorAll('img').forEach(i => i.addEventListener('load', () => view.requestMeasure()))
    d.querySelectorAll('details').forEach(i => i.addEventListener('toggle', () => view.requestMeasure()))
    if (!d.textContent.trim() && !d.querySelector('img,hr,svg,video')) { d.classList.add('sj-empty'); d.textContent = '‹html›' }
    enterSource(d, view)
    return d
  }
}
export function sanitize(html) {
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true, FORBID_ATTR: ['style', 'class', 'id', 'srcset', 'contenteditable'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'picture-source'],
  })
  const src = new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img')
  frag.querySelectorAll('img').forEach((i, n) => { i.src = resolveSrc(src[n]?.getAttribute('src') || ''); i.referrerPolicy = 'no-referrer' })
  return frag
}

// —— 块清单：只随语法树变化而重算 ——
const cache = new WeakMap()
const descend = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem'])
export function blocks(state) {
  const tree = syntaxTree(state)
  let list = cache.get(tree)
  if (list) return list
  list = []
  tree.iterate({
    mode: IterMode.IgnoreMounts,
    enter(n) {
      if (descend.has(n.name)) return true
      const doc = state.doc, line = doc.lineAt(n.from)
      const lead = doc.sliceString(line.from, n.from)
      if (n.name === 'Table') {
        if (/^[\s>]*$/.test(lead)) {
          // 规范会把紧跟其后、不含竖线的文字也算作一行；那多半是正文，不收进表格
          let last = doc.lineAt(n.to)
          while (last.number > line.number + 1 && !last.text.includes('|')) last = doc.line(last.number - 1)
          list.push({ kind: 'table', from: line.from, to: last.to })
        }
      } else if (n.name === 'MathBlock') {
        if (/^[\s>]*$/.test(lead)) list.push({ kind: 'math', from: line.from, to: n.to, src: doc.sliceString(n.from, n.to).replace(/^\$\$/, '').replace(/\$\$\s*$/, '').replace(/\n[ \t]*>[ \t]?/g, lead.includes('>') ? '\n' : '$&') })
      } else if (n.name === 'FencedCode') {
        const info = n.node.getChild('CodeInfo')
        if (info && /^mermaid$/i.test(doc.sliceString(info.from, info.to).trim()) && /^\s*$/.test(lead) && n.node.getChildren('CodeMark').length > 1) {
          const a = line.to + 1, b = doc.lineAt(n.to).from - 1
          list.push({ kind: 'mermaid', from: line.from, to: n.to, src: b > a ? doc.sliceString(a, b) : '' })
        }
      } else if (n.name === 'HTMLBlock') {
        const to = n.to, src = doc.sliceString(n.from, to)
        if (/^\s*$/.test(lead) && !/^<(script|style)/i.test(src)) list.push({ kind: 'html', from: line.from, to: doc.lineAt(to).to, src })
      }
      return false
    },
  })
  cache.set(tree, list)
  return list
}

const dark = () => matchMedia('(prefers-color-scheme: dark)').matches
function build(state) {
  const deco = []
  for (const b of blocks(state)) {
    if (b.to > state.doc.length) continue
    if (b.kind === 'table') {
      deco.push(Decoration.replace({ widget: new TableWidget(state.doc.sliceString(b.from, b.to), parseTable(state, b.from, b.to)), block: true }).range(b.from, b.to))
      continue
    }
    const active = touches(state, b.from, b.to)
    const w = b.kind === 'math' ? new MathWidget(b.src, active) : b.kind === 'mermaid' ? new MermaidWidget(b.src, active, dark()) : active ? null : new HtmlWidget(b.src)
    if (!active) deco.push(Decoration.replace({ widget: w, block: true }).range(b.from, b.to))
    else if (w) deco.push(Decoration.widget({ widget: w, block: true, side: 1 }).range(b.to))
  }
  return Decoration.set(deco, true)
}

export const blockField = StateField.define({
  create(state) { ensureSyntaxTree(state, Math.min(state.doc.length, 200000), 60); return build(state) },
  update(deco, tr) {
    const treeChanged = syntaxTree(tr.state) !== syntaxTree(tr.startState)
    if (tr.docChanged || treeChanged || settled(tr) || (tr.selection && !isDragging(tr))) return build(tr.state)
    return deco
  },
  provide: f => EditorView.decorations.from(f),
})

export const tableAt = (state, pos) => blocks(state).find(b => b.kind === 'table' && pos >= b.from && pos <= b.to)

// 光标一旦落进表格范围，就交给对应的单元格
export const tableFocus = EditorView.updateListener.of(u => {
  if (!u.selectionSet || u.transactions.some(t => t.annotation(cellEdit))) return
  const sel = u.state.selection.main
  if (!sel.empty || !u.view.hasFocus) return
  const b = tableAt(u.state, sel.head)
  if (!b) return
  const line = u.state.doc.lineAt(sel.head), first = u.state.doc.lineAt(b.from).number
  const r = Math.max(0, line.number - first - (line.number > first ? 1 : 0))
  let c = splitRow(line.text, line.from).findIndex(x => sel.head <= x.to)
  if (c < 0) c = 0
  queueMicrotask(() => focusCell(u.view, b.from, r, c))
})
