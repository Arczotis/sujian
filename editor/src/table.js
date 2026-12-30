// 所见即所得表格：单元格就地编辑，只改动对应的那几个字符
import { WidgetType, EditorView } from '@codemirror/view'
import { Annotation } from '@codemirror/state'
import { undo, redo } from '@codemirror/commands'
import { renderInline } from './inline.js'
import { post } from './env.js'

export const cellEdit = Annotation.define()

export function splitRow(text, base = 0, prefix = 0) {
  let i = prefix
  while (/\s/.test(text[i] || '')) i++
  if (text[i] === '|') i++
  const cells = []
  let start = i, end = text.length
  for (; i <= end; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '|' || i >= end) {
      const raw = text.slice(start, Math.min(i, end))
      if (i >= end && !raw.trim()) break
      const lead = raw.length - raw.trimStart().length, trimmed = raw.trim()
      cells.push(trimmed
        ? { from: base + start + lead, to: base + start + lead + trimmed.length, text: trimmed }
        : { from: base + start, to: base + Math.min(i, end), text: '', blank: true })
      start = i + 1
    }
  }
  return cells
}

const quotePrefix = /^(?:\s{0,3}>\s?)*/
export function parseTable(state, from, to) {
  const a = state.doc.lineAt(from), b = state.doc.lineAt(to), rows = []
  let align = []
  for (let n = a.number; n <= b.number; n++) {
    const line = state.doc.line(n), pre = quotePrefix.exec(line.text)[0].length
    const cells = splitRow(line.text, line.from, pre)
    if (n === a.number + 1) align = cells.map(c => /^:.*:$/.test(c.text) ? 'center' : /:$/.test(c.text) ? 'right' : /^:/.test(c.text) ? 'left' : '')
    else rows.push({ line, cells, prefix: line.text.slice(0, pre) + /^\s*/.exec(line.text.slice(pre))[0] })
  }
  const cols = Math.max(1, rows[0].cells.length)
  return { from: a.from, to: b.to, rows, align, cols, delim: state.doc.line(a.number + 1) }
}

const esc = s => s.replace(/\r?\n/g, '<br>').replace(/\u00a0/g, ' ').replace(/(\\*)\|/g, (m, b) => (b.length % 2 ? m : b + '\\|')).trim()
const unesc = s => s.replace(/\\\|/g, '|')

export class TableWidget extends WidgetType {
  constructor(source, table) { super(); this.source = source; this.rows = table.rows.map(r => r.cells.map(c => c.text)); this.align = table.align; this.cols = table.cols }
  eq(o) { return o.source === this.source }
  get estimatedHeight() { return this.rows.length * 41 + 16 }
  ignoreEvent() { return true }
  toDOM(view) {
    const dom = document.createElement('div')
    dom.className = 'sj-table'
    dom.innerHTML = '<div class="sj-table-scroll"><table><thead></thead><tbody></tbody></table></div><button class="sj-add sj-add-col" tabindex="-1" title="添加列"></button><button class="sj-add sj-add-row" tabindex="-1" title="添加行"></button>'
    this.fill(dom)
    attach(dom, view)
    return dom
  }
  updateDOM(dom) {
    if (!dom.classList?.contains('sj-table')) return false
    this.fill(dom)
    return true
  }
  fill(dom) {
    const [head, body] = [dom.querySelector('thead'), dom.querySelector('tbody')]
    const sync = (parent, tag, rows, offset) => {
      while (parent.rows.length > rows.length) parent.deleteRow(-1)
      while (parent.rows.length < rows.length) parent.insertRow()
      rows.forEach((cells, r) => {
        const tr = parent.rows[r]
        while (tr.cells.length > this.cols) tr.lastElementChild.remove()
        while (tr.cells.length < this.cols) {
          const td = document.createElement(tag); td.contentEditable = 'true'; td.spellcheck = false; tr.append(td)
        }
        for (let c = 0; c < this.cols; c++) {
          const td = tr.cells[c], text = cells[c] || ''
          td.dataset.r = r + offset; td.dataset.c = c
          td.style.textAlign = this.align[c] || ''
          if (td === document.activeElement) { td.sjText = text; continue }
          if (td.sjText !== text || td.sjRaw) { td.sjText = text; td.sjRaw = false; td.replaceChildren(renderInline(text)) }
        }
      })
    }
    sync(head, 'th', this.rows.slice(0, 1), 0)
    sync(body, 'td', this.rows.slice(1), 1)
  }
}

const current = (dom, view) => {
  const pos = view.posAtDOM(dom), line = view.state.doc.lineAt(pos)
  let n = line.number
  const doc = view.state.doc, rows = dom.querySelectorAll('tr').length
  return parseTable(view.state, line.from, doc.line(Math.min(doc.lines, n + rows)).to)
}
const at = td => [+td.dataset.r, +td.dataset.c]
const cellAt = (dom, r, c) => dom.querySelector(`[data-r="${r}"][data-c="${c}"]`)
const place = (td, end = true) => {
  td.focus({ preventScroll: true })
  const s = getSelection(), range = document.createRange()
  range.selectNodeContents(td); if (end !== 'all') range.collapse(!end)
  s.removeAllRanges(); s.addRange(range)
  td.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function commit(dom, view, td) {
  const [r, c] = at(td), t = current(dom, view), row = t.rows[r]
  if (!row) return
  const next = esc(td.textContent), cell = row.cells[c]
  if (cell ? cell.text === next : !next) return
  let change
  if (cell) change = cell.blank || !next ? { from: cell.from, to: cell.to, insert: next ? ` ${next} ` : cell.blank ? '  ' : '' } : { from: cell.from, to: cell.to, insert: next }
  else {
    let tail = row.line.text.trimEnd(), add = /(^|[^\\])\|$/.test(tail) ? '' : ' |'
    for (let i = row.cells.length; i <= c; i++) add += i === c ? ` ${next} |` : '  |'
    change = { from: row.line.from + tail.length, to: row.line.to, insert: add }
  }
  view.dispatch({ changes: change, annotations: cellEdit.of(true), userEvent: 'input.type' })
}

const blankRow = (t, prefix) => prefix + '|' + '  |'.repeat(t.cols)
export function tableOp(dom, view, op, r, c) {
  const t = current(dom, view), changes = []
  let focus = [r, c]
  const insertRow = i => { // 在第 i 行之后插入（0 = 表头 → 分隔行之后）
    const after = i === 0 ? t.delim : t.rows[i].line
    changes.push({ from: after.to, insert: '\n' + blankRow(t, t.rows[i].prefix) })
  }
  const eachLine = fn => {
    t.rows.forEach((row, i) => fn(row.line, row.cells, i))
    fn(t.delim, splitRow(t.delim.text, t.delim.from, t.rows[0].prefix.length), -1)
  }
  const rebuild = fn => eachLine((line, cells, i) => {
    const texts = Array.from({ length: t.cols }, (_, k) => cells[k]?.text ?? (i < 0 ? '---' : ''))
    changes.push({ from: line.from, to: line.to, insert: t.rows[0].prefix + '| ' + fn(texts, i).join(' | ') + ' |' })
  })
  if (op === 'row-below') { insertRow(r); focus = [r + 1, c] }
  else if (op === 'row-above') { if (r === 0) return; insertRow(r - 1) }
  else if (op === 'row-delete') {
    if (r === 0) return
    const l = t.rows[r].line
    changes.push({ from: l.from - 1, to: l.to }); focus = [Math.min(r, t.rows.length - 2), c]
  } else if (op === 'col-right' || op === 'col-left') {
    const k = c + (op === 'col-right' ? 1 : 0)
    rebuild((x, i) => x.toSpliced(k, 0, i < 0 ? '---' : '')); focus = [r, k]
  } else if (op === 'col-delete') {
    if (t.cols < 2) return
    rebuild(x => x.toSpliced(c, 1)); focus = [r, Math.max(0, c - 1)]
  } else if (op.startsWith('align-')) {
    const a = op.slice(6), cells = splitRow(t.delim.text, t.delim.from, t.rows[0].prefix.length), cell = cells[c]
    if (!cell) return
    const dash = '-'.repeat(Math.max(3, cell.text.replace(/:/g, '').length))
    changes.push({ from: cell.from, to: cell.to, insert: a === 'center' ? `:${dash}:` : a === 'right' ? `${dash}:` : a === 'left' ? `:${dash}` : dash })
  } else if (op === 'delete') {
    const doc = view.state.doc
    view.dispatch({ changes: { from: t.from, to: Math.min(doc.length, t.to) }, selection: { anchor: t.from }, userEvent: 'delete' })
    view.focus(); return
  }
  document.activeElement?.blur?.()
  view.dispatch({ changes, annotations: cellEdit.of(true), userEvent: 'input' })
  const td = cellAt(dom, ...focus); if (td) place(td)
}

export function focusCell(view, tableFrom, r, c, end = true) {
  for (const dom of view.contentDOM.querySelectorAll('.sj-table')) {
    if (view.state.doc.lineAt(view.posAtDOM(dom)).from !== tableFrom) continue
    const rows = dom.querySelectorAll('tr').length
    const td = cellAt(dom, r < 0 ? rows - 1 : Math.min(r, rows - 1), c) || cellAt(dom, 0, 0)
    if (td) { place(td, end); return true }
  }
  return false
}

function leave(dom, view, dir) {
  const t = current(dom, view), doc = view.state.doc
  if (dir > 0) {
    if (t.to >= doc.length) view.dispatch({ changes: { from: doc.length, insert: '\n\n' }, selection: { anchor: doc.length + 2 }, scrollIntoView: true })
    else {
      // 紧跟着的空行只是表格与下文的间隔，落点直接放在它上面即可
      view.dispatch({ selection: { anchor: t.to + 1 }, scrollIntoView: true })
    }
  } else if (t.from === 0) view.dispatch({ changes: { from: 0, insert: '\n' }, selection: { anchor: 0 } })
  else view.dispatch({ selection: { anchor: t.from - 1 }, scrollIntoView: true })
  view.focus()
}

let menuTarget = null
export function tableMenu(op) { if (menuTarget?.dom.isConnected) tableOp(menuTarget.dom, menuTarget.view, op, menuTarget.r, menuTarget.c) }

function attach(dom, view) {
  const cell = e => e.target.closest?.('td,th')
  let composing = false
  dom.addEventListener('focusin', e => {
    const td = cell(e); if (!td) return
    dom.classList.add('sj-editing')
    const raw = unesc(td.sjText || '')
    if (td.textContent !== raw || td.childElementCount) {
      td.textContent = raw; td.sjRaw = true
      // 内容由渲染态换成源码态后，把光标放回末尾
      requestAnimationFrame(() => { if (document.activeElement === td) place(td) })
    }
  })
  dom.addEventListener('focusout', e => {
    const td = cell(e); if (!td) return
    dom.classList.remove('sj-editing')
    commit(dom, view, td)
    td.sjText = esc(td.textContent); td.sjRaw = false
    td.replaceChildren(renderInline(td.sjText))
  })
  dom.addEventListener('compositionstart', () => { composing = true })
  dom.addEventListener('compositionend', e => { composing = false; const td = cell(e); if (td) commit(dom, view, td) })
  dom.addEventListener('input', e => { const td = cell(e); if (td && !composing) commit(dom, view, td) })
  dom.addEventListener('paste', e => {
    const td = cell(e); if (!td) return
    e.preventDefault(); e.stopPropagation()
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain').trim().replace(/\s*\r?\n\s*/g, ' '))
  })
  dom.addEventListener('keydown', e => {
    const td = cell(e); if (!td || e.isComposing || e.keyCode === 229) return
    const [r, c] = at(td), rows = dom.querySelectorAll('tr').length, cols = td.parentNode.cells.length
    const mod = e.metaKey || e.ctrlKey
    const stop = () => { e.preventDefault(); e.stopPropagation() }
    const caret = () => { const s = getSelection(); if (!s.rangeCount) return [0, 0]
      const x = s.getRangeAt(0).cloneRange(), len = x.toString().length; x.setStart(td, 0); return [x.toString().length, td.textContent.length, len] }
    if (e.key === 'Tab') {
      stop()
      let i = r * cols + c + (e.shiftKey ? -1 : 1)
      if (i < 0) return leave(dom, view, -1)
      if (i >= rows * cols) return tableOp(dom, view, 'row-below', r, -1 + 1)
      place(cellAt(dom, Math.floor(i / cols), i % cols), 'all')
    } else if (e.key === 'Enter') {
      stop()
      if (mod && e.shiftKey) leave(dom, view, 1)
      else if (mod) tableOp(dom, view, 'row-below', r, c)
      else if (e.shiftKey) document.execCommand('insertText', false, '<br>')
      else if (r + 1 < rows) place(cellAt(dom, r + 1, c))
      else leave(dom, view, 1)
    } else if (e.key === 'ArrowDown') { stop(); r + 1 < rows ? place(cellAt(dom, r + 1, c)) : leave(dom, view, 1) }
    else if (e.key === 'ArrowUp') { stop(); r > 0 ? place(cellAt(dom, r - 1, c)) : leave(dom, view, -1) }
    else if (e.key === 'ArrowRight' && !e.shiftKey && !mod) { const [p, n, l] = caret(); if (p === n && !l) { stop(); const i = r * cols + c + 1; i < rows * cols ? place(cellAt(dom, Math.floor(i / cols), i % cols), false) : leave(dom, view, 1) } }
    else if (e.key === 'ArrowLeft' && !e.shiftKey && !mod) { const [p, , l] = caret(); if (p === 0 && !l) { stop(); const i = r * cols + c - 1; i >= 0 ? place(cellAt(dom, Math.floor(i / cols), i % cols)) : leave(dom, view, -1) } }
    else if (e.key === 'Escape') { stop(); leave(dom, view, 1) }
    else if (mod && e.key === 'Backspace' && e.shiftKey) { stop(); tableOp(dom, view, 'row-delete', r, c) }
    else if (mod && e.key.toLowerCase() === 'z') {
      stop(); (e.shiftKey ? redo : undo)(view)
      if (td.isConnected && document.activeElement === td) { td.textContent = unesc(td.sjText || ''); place(td) }
      else if (!dom.isConnected || !focusCell(view, view.state.doc.lineAt(view.posAtDOM(dom)).from, r, c)) view.focus()   // 撤销把这一行 / 整张表收走了
    } else if (mod && ['b', 'i', 'e'].includes(e.key.toLowerCase())) {
      stop(); wrapCell({ b: '**', i: '*', e: '`' }[e.key.toLowerCase()])
    }
  })
  dom.addEventListener('contextmenu', e => {
    const td = cell(e); if (!td) return
    e.preventDefault(); e.stopPropagation()
    const [r, c] = at(td)
    menuTarget = { dom, view, r, c }
    post('tableMenu', { header: r === 0, single: td.parentNode.cells.length < 2 })
  })
  dom.addEventListener('mousedown', e => {
    const btn = e.target.closest('.sj-add')
    if (btn) {
      e.preventDefault()
      const rows = dom.querySelectorAll('tr').length, cols = dom.querySelector('tr').cells.length
      btn.classList.contains('sj-add-row') ? tableOp(dom, view, 'row-below', rows - 1, 0) : tableOp(dom, view, 'col-right', 0, cols - 1)
    }
    const a = e.target.closest('a[data-href]')
    if (a && (e.metaKey || e.ctrlKey)) { e.preventDefault(); post('open', { href: a.dataset.href }) }
  })
}

export function wrapCell(mark) {
  const s = getSelection().toString()
  document.execCommand('insertText', false, mark + s + mark)
  if (!s) for (let i = 0; i < mark.length; i++) getSelection().modify('move', 'backward', 'character')
}
export const inCell = () => document.activeElement?.closest?.('.sj-table td, .sj-table th')
