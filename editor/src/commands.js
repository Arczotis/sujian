// 编辑命令与按键
import { EditorSelection } from '@codemirror/state'
import { syntaxTree, ensureSyntaxTree, indentUnit } from '@codemirror/language'
import { insertNewlineContinueMarkup, deleteMarkupBackward } from '@codemirror/lang-markdown'
import { insertNewlineAndIndent, cursorCharLeft, cursorLineBoundaryBackward } from '@codemirror/commands'
import { prefixLength } from './live.js'
import { tableAt, blocks } from './blocks.js'
import { focusCell, inCell, wrapCell } from './table.js'

const up = (state, pos, side, re) => { for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) if (re.test(n.name)) return n; return null }
export const enclosing = (state, pos, re) => up(state, pos, -1, re) || up(state, pos, 1, re)
const inCode = (state, pos) => enclosing(state, pos, /^(FencedCode|CodeBlock|MathBlock|FrontMatter|HTMLBlock)$/)

const nodeOf = { '**': 'StrongEmphasis', '*': 'Emphasis', '~~': 'Strikethrough', '==': 'Highlight', '`': 'InlineCode' }
export const toggleWrap = mark => view => {
  if (inCell()) { wrapCell(mark); return true }
  const { state } = view
  if (inCode(state, state.selection.main.head)) return true
  view.dispatch(state.changeByRange(r => {
    const n = enclosing(state, r.head, new RegExp(`^${nodeOf[mark]}$`))
    const k = mark.length
    if (n && r.from >= n.from && r.to <= n.to) {
      const shift = p => Math.max(n.from, Math.min(p - k, n.to - 2 * k))
      return { changes: [{ from: n.from, to: n.from + k }, { from: n.to - k, to: n.to }], range: EditorSelection.range(shift(r.anchor), shift(r.head)) }
    }
    let { from, to } = r
    const s = state.sliceDoc(from, to)
    from += s.length - s.trimStart().length; to -= s.trim() ? s.length - s.trimEnd().length : 0
    if (from > to) from = to
    return { changes: [{ from, insert: mark }, { from: to, insert: mark }], range: EditorSelection.range(from + k, to + k) }
  }), { userEvent: 'input', scrollIntoView: true })
  view.focus(); return true
}

const selectedLines = state => {
  const out = [], seen = new Set()
  for (const r of state.selection.ranges) for (let p = r.from; ;) {
    const l = state.doc.lineAt(p)
    if (!seen.has(l.number)) { seen.add(l.number); out.push(l) }
    if (l.to >= r.to || l.number === state.doc.lines) break
    p = l.to + 1
  }
  return out
}
const bodyStart = /^(\s*(?:>[ \t]?)*\s*)(#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/

export const setBlock = (kind, arg) => view => {
  const { state } = view, lines = selectedLines(state)
  if (inCell() || inCode(state, state.selection.main.head)) return true
  const many = lines.filter(l => l.text.trim()).length > 1
  let num = 0
  const make = () => kind === 'heading' ? '#'.repeat(arg) + ' ' : kind === 'bullet' ? '- ' : kind === 'task' ? '- [ ] ' : kind === 'ordered' ? ++num + '. ' : ''
  const test = { heading: new RegExp(`^#{${arg}}\\s`), bullet: /^[-*+]\s+(?!\[[ xX]\])/, task: /^[-*+]\s+\[[ xX]\]/, ordered: /^\d+[.)]\s/ }[kind]
  const target = lines.filter(l => !many || l.text.trim())
  const all = test && target.every(l => test.test(l.text.slice(bodyStart.exec(l.text)[1].length)))
  const changes = target.map(l => {
    const m = bodyStart.exec(l.text), a = l.from + m[1].length
    const lead = kind === 'heading' && !/>/.test(m[1]) ? l.from : a
    return { from: lead, to: a + (m[2]?.length || 0), insert: all ? '' : make() }
  })
  view.dispatch({ changes, userEvent: 'input', selection: state.selection.map(state.changes(changes), 1), scrollIntoView: true })
  view.focus(); return true
}
export const toggleQuote = view => {
  const lines = selectedLines(view.state), all = lines.every(l => /^\s{0,3}>/.test(l.text) || !l.text.trim()) && lines.some(l => l.text.trim())
  const changes = lines.map(l => all ? { from: l.from, to: l.from + (/^\s{0,3}>[ \t]?/.exec(l.text)?.[0].length || 0) } : { from: l.from, insert: '> ' })
  view.dispatch({ changes, selection: view.state.selection.map(view.state.changes(changes), 1), userEvent: 'input' })
  view.focus(); return true
}

// 插入独立的块：自动补齐前后的空行
export const insertBlock = (text, cursor, end = cursor) => view => {
  if (inCell()) return true
  const { state } = view, r = state.selection.main, line = state.doc.lineAt(r.to), picked = state.sliceDoc(r.from, r.to)
  const empty = !line.text.trim()
  const prev = line.number > 1 ? state.doc.line(line.number - 1).text.trim() : '', next = line.number < state.doc.lines ? state.doc.line(line.number + 1).text.trim() : ''
  const replaceSel = picked && text.includes('\0')
  const body = text.replace('\0', replaceSel ? picked : '')
  const from = replaceSel ? r.from : empty ? line.from : line.to, to = replaceSel ? r.to : empty ? line.to : line.to
  const before = replaceSel ? (r.from === state.doc.lineAt(r.from).from ? '' : '\n\n') : empty ? (prev ? '\n' : '') : '\n\n'
  const after = (replaceSel ? r.to < line.to : false) ? '\n\n' : next || line.number === state.doc.lines ? '\n' : ''
  view.dispatch({ changes: { from, to, insert: before + body + after }, selection: { anchor: from + before.length + cursor, head: from + before.length + end }, userEvent: 'input', scrollIntoView: true })
  view.focus(); return true
}
export const insertTable = view => {
  insertBlock('|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |', 2)(view)
  return true
}
export const insertLink = image => view => {
  if (inCell()) { wrapCell(''); return true }
  const { state } = view, r = state.selection.main, text = state.sliceDoc(r.from, r.to)
  const isUrl = /^https?:\/\/\S+$/.test(text), pre = image ? '![' : '['
  const insert = isUrl ? `${pre}](${text})` : `${pre}${text}]()`
  const anchor = isUrl || !text ? r.from + pre.length : r.from + insert.length - 1
  view.dispatch({ changes: { from: r.from, to: r.to, insert }, selection: { anchor }, userEvent: 'input' })
  view.focus(); return true
}

// —— 回车：正文里是「新段落」，⇧回车才是换行 ——
export function enter(view) {
  const { state } = view, r = state.selection.main
  if (state.selection.ranges.length > 1) return false
  const line = state.doc.lineAt(r.head)
  if (!r.empty) return false
  const fence = /^(\s*)(`{3,}|~{3,})[^`]*$/.exec(line.text)
  if (fence && r.head === line.to) {
    const n = enclosing(state, line.to, /^FencedCode$/)
    if (n && state.doc.lineAt(n.from).number === line.number && n.getChildren('CodeMark').length < 2) {
      view.dispatch({ changes: { from: line.to, insert: `\n${fence[1]}\n${fence[1]}${fence[2]}` }, selection: { anchor: line.to + 1 + fence[1].length }, userEvent: 'input', scrollIntoView: true })
      return true
    }
  }
  if (/^\$\$\s*$/.test(line.text) && r.head === line.to) {
    const n = enclosing(state, line.to, /^MathBlock$/)
    if (n && state.doc.lineAt(n.from).number === line.number && !/\n[^]*\$\$\s*$/.test(state.sliceDoc(n.from, n.to))) {
      view.dispatch({ changes: { from: line.to, insert: '\n\n$$' }, selection: { anchor: line.to + 1 }, userEvent: 'input', scrollIntoView: true })
      return true
    }
  }
  if (inCode(state, r.head)) return insertNewlineAndIndent(view)
  if (r.head === line.to && /^\|(?:[^|]*[^|\s][^|]*\|){2,}\s*$/.test(line.text) && !tableAt(state, r.head)) {
    const cols = line.text.trim().slice(1, -1).split('|').length
    const insert = '\n|' + ' --- |'.repeat(cols) + '\n|' + '  |'.repeat(cols), nx = line.number < state.doc.lines && state.doc.line(line.number + 1).text.trim()
    view.dispatch({ changes: { from: line.to, insert: insert + (nx ? '\n' : '') }, userEvent: 'input' })
    requestAnimationFrame(() => focusCell(view, line.from, 1, 0))
    return true
  }
  if (enclosing(state, r.head, /^(ListItem|Blockquote)$/)) return insertNewlineContinueMarkup(view) || insertNewlineAndIndent(view)
  const blank = !line.text.trim()
  if (blank) return insertNewlineAndIndent(view)
  if (r.head === line.from) { view.dispatch({ changes: { from: line.from, insert: '\n\n' }, selection: { anchor: line.from + 2 }, userEvent: 'input', scrollIntoView: true }); return true }
  const rest = /^[ \t]*/.exec(state.sliceDoc(r.head, line.to))[0].length
  view.dispatch({ changes: { from: r.head, to: r.head + rest, insert: '\n\n' }, selection: { anchor: r.head + 2 }, userEvent: 'input', scrollIntoView: true })
  return true
}
export const softBreak = view => {
  view.dispatch(view.state.replaceSelection('\n'), { userEvent: 'input', scrollIntoView: true }); return true
}

export function backspace(view) {
  const { state } = view, r = state.selection.main
  if (!r.empty || state.selection.ranges.length > 1) return false
  const line = state.doc.lineAt(r.head), pre = prefixLength(state, line)
  if (pre && r.head === line.from + pre) {
    const m = /^((?:\s{0,3}>[ \t]?)*)(\s*(?:[-*+]|\d{1,9}[.)])[ \t](?:\[[ xX]\][ \t])?)?/.exec(line.text)
    if (m[2]) {
      if (listShift(-1)(view)) return true
      const from = line.from + m[1].length, prev = line.number > 1 && state.doc.line(line.number - 1).text.trim()
      // 退出列表成为正文时，与上一项隔开一行，否则会被并回上一项
      view.dispatch({ changes: { from, to: line.from + pre, insert: prev && !m[1] ? '\n' : '' }, userEvent: 'delete' })
      return true
    }
    const last = /\s{0,3}>[ \t]?$/.exec(m[1])
    view.dispatch({ changes: { from: line.from + last.index, to: line.from + m[1].length }, userEvent: 'delete' }); return true
  }
  const h = /^(#{1,6})[ \t]+/.exec(line.text)
  if (h && r.head === line.from + h[0].length && enclosing(state, r.head, /^ATXHeading/)) { view.dispatch({ changes: { from: line.from, to: r.head }, userEvent: 'delete' }); return true }
  if (r.head === line.from && line.number > 1) {
    const prev = state.doc.line(line.number - 1)
    const t = tableAt(state, prev.to)
    if (t) { if (!line.text.trim() && line.number < state.doc.lines) view.dispatch({ changes: { from: line.from, to: line.to + 1 }, userEvent: 'delete' }); return focusCell(view, t.from, -1, 0) }
    const b = blocks(state).find(x => x.to === prev.to)
    if (b) { view.dispatch({ selection: { anchor: b.to }, userEvent: 'select' }); return true }
    // 与回车对称：一次退回整个段落间隔
    if (!prev.text.trim() && prev.number > 1 && !inCode(state, r.head) && state.doc.line(prev.number - 1).text.trim() && !tableAt(state, prev.from - 1) && !inCode(state, prev.from - 1)) {
      view.dispatch({ changes: { from: prev.from - 1, to: line.from }, userEvent: 'delete', scrollIntoView: true }); return true
    }
  }
  return deleteMarkupBackward(view)
}

export function arrowLeft(view) {
  const { state } = view, r = state.selection.main
  if (!r.empty) return false
  const line = state.doc.lineAt(r.head), pre = prefixLength(state, line)
  if (!pre || r.head !== line.from + pre) return false
  if (line.number > 1) view.dispatch({ selection: { anchor: line.from - 1 }, scrollIntoView: true, userEvent: 'select' })
  return true
}

// 上下键走进表格 / 公式 / 图表，而不是一跃而过
const vertical = dir => view => {
  const { state } = view, r = state.selection.main
  if (!r.empty || state.selection.ranges.length > 1) return false
  const list = blocks(state), here = state.doc.lineAt(r.head)
  if (list.some(b => r.head >= b.from && r.head <= b.to)) return false
  const to = view.moveVertically(r, dir > 0).head
  const b = dir > 0 ? list.find(b => b.from > here.to && b.from <= Math.max(to, here.to + 1)) : list.findLast(b => b.to < here.from && b.to >= Math.min(to, here.from - 1))
  if (!b || state.doc.lineAt(to).number === here.number) return false
  // 中间还隔着别的行时，先正常移动
  if (dir > 0 ? state.doc.lineAt(b.from).number > here.number + 1 : state.doc.lineAt(b.to).number < here.number - 1) return false
  if (b.kind === 'table') return focusCell(view, b.from, dir > 0 ? 0 : -1, 0)
  view.dispatch({ selection: { anchor: dir > 0 ? b.from : b.to }, scrollIntoView: true, userEvent: 'select' })
  return true
}

// 紧贴表格 / HTML 的空行一旦有字就会被并进去，要隔开一行。
// 普通按键在落字前隔开；输入法组字先于 keydown 到达且期间不能动周围的行，故先记下、组完再隔。
function crowded(state) {
  const r = state.selection.main, line = state.doc.lineAt(r.head)
  if (!r.empty || line.text.trim()) return null
  const near = n => n >= 1 && n <= state.doc.lines && blocks(state).some(b => (b.kind === 'table' || b.kind === 'html') && state.doc.lineAt(b.from).number <= n && state.doc.lineAt(b.to).number >= n)
  if (!near(line.number - 1) && !near(line.number + 1)) return null
  const filled = n => n >= 1 && n <= state.doc.lines && !!state.doc.line(n).text.trim()
  return { above: filled(line.number - 1), below: filled(line.number + 1) }
}
let pending = null
export const room = {
  key(view) {
    const c = crowded(view.state), line = view.state.doc.lineAt(view.state.selection.main.head)
    if (c) view.dispatch({ changes: { from: line.from, to: line.to, insert: (c.above ? '\n' : '') + (c.below ? '\n' : '') }, selection: { anchor: line.from + (c.above ? 1 : 0) }, userEvent: 'input' })
  },
  start(view) { pending = crowded(view.state) },
  end(view) {
    const c = pending; pending = null
    if (c) setTimeout(() => {
      const line = view.state.doc.lineAt(view.state.selection.main.head), changes = []
      if (view.composing || !line.text.trim()) return
      if (c.above) changes.push({ from: line.from, insert: '\n' })
      if (c.below) changes.push({ from: line.to, insert: '\n' })
      const set = view.state.changes(changes)
      view.dispatch({ changes: set, selection: { anchor: view.state.selection.main.head + (c.above ? 1 : 0) }, userEvent: 'input' })
    }, 30)
  },
}

// —— 列表缩进 ——
export const listShift = dir => view => {
  const { state } = view, line = state.doc.lineAt(state.selection.main.head)
  const item = enclosing(state, line.from + Math.max(prefixLength(state, line), 0), /^ListItem$/)
  if (!item) return false
  const col = n => { const l = state.doc.lineAt(n.from); return n.from - l.from }
  const changes = []
  const each = fn => { for (let n = state.doc.lineAt(item.from).number, e = state.doc.lineAt(item.to).number; n <= e; n++) { const l = state.doc.line(n); if (l.text.trim()) fn(l) } }
  const first = state.doc.lineAt(item.from), quote = /^(?:\s{0,3}>[ \t]?)*/.exec(first.text)[0].length
  if (dir > 0) {
    const prev = item.prevSibling
    if (!prev || prev.name !== 'ListItem') return true
    const m = prev.getChild('ListMark'), w = m.to + 1 - prev.from - (col(item) - col(prev))
    if (w <= 0) return true
    each(l => changes.push({ from: l.from + (quote && /^\s{0,3}>/.test(l.text) ? quote : 0), insert: ' '.repeat(w) }))
  } else {
    const parent = item.parent?.parent
    if (parent?.name !== 'ListItem') return false
    const w = col(item) - col(parent)
    each(l => {
      const q = quote && /^\s{0,3}>/.test(l.text) ? quote : 0, ws = /^[ \t]*/.exec(l.text.slice(q))[0].length
      changes.push({ from: l.from + q, to: l.from + q + Math.min(w, ws) })
    })
  }
  const own = item.getChild('ListMark'), label = state.sliceDoc(own.from, own.to)
  if (dir > 0 && /\d/.test(label)) changes.push({ from: own.from, to: own.to - 1, insert: '1' })
  view.dispatch({ changes, userEvent: 'input.indent' })
  renumber(view)
  return true
}
function renumber(view) {
  const { state } = view, tree = ensureSyntaxTree(state, state.doc.length, 80) || syntaxTree(state)
  let top = null
  for (let n = tree.resolveInner(state.selection.main.head, -1); n; n = n.parent) if (/List$/.test(n.name)) top = n
  if (!top) return
  const changes = []
  tree.iterate({ from: top.from, to: top.to, enter(n) {
    if (n.name !== 'OrderedList') return
    let num = null
    for (const it of n.node.getChildren('ListItem')) {
      const m = it.getChild('ListMark'), cur = +state.sliceDoc(m.from, m.to - 1)
      if (num === null) num = cur
      else if (cur !== ++num && String(cur).length === String(num).length) changes.push({ from: m.from, to: m.to - 1, insert: String(num) })
    }
  } })
  if (changes.length) view.dispatch({ changes, userEvent: 'input.renumber' })
}
export const tab = view => {
  if (enclosing(view.state, view.state.selection.main.head, /^ListItem$/) && listShift(1)(view)) return true
  view.dispatch(view.state.replaceSelection(inCode(view.state, view.state.selection.main.head) ? view.state.facet(indentUnit) : '    '), { userEvent: 'input' })
  return true
}
export const shiftTab = view => { listShift(-1)(view); return true }

export const keys = [
  { key: 'Enter', run: enter, shift: softBreak },
  { key: 'Backspace', run: backspace },
  { key: 'ArrowLeft', run: arrowLeft },
  { key: 'ArrowDown', run: vertical(1) },
  { key: 'ArrowUp', run: vertical(-1) },
  { key: 'Tab', run: tab, shift: shiftTab },
]
