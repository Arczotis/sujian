import { EditorState, Compartment, Prec, Transaction } from '@codemirror/state'
import { EditorView, keymap, drawSelection, dropCursor, placeholder, highlightSpecialChars } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap, undo, redo } from '@codemirror/commands'
import { syntaxHighlighting, HighlightStyle, indentUnit, syntaxTree, LanguageDescription } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { searchKeymap } from '@codemirror/search'
import { tags as t } from '@lezer/highlight'
import { ctx, post, isDark } from './env.js'
import { syntaxExtensions } from './syntax.js'
import { livePreview, engagement } from './live.js'
import { blockField, tableFocus } from './blocks.js'
import { settle, engage } from './active.js'
import { tableMenu, focusCell, inCell } from './table.js'
import { findPanel, openFind, findNext, findPrevious } from './search.js'
import { outline } from './outline.js'
import * as C from './commands.js'

const codeColors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], class: 'c-kw' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], class: 'c-str' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: 'c-com' },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name), t.unit, t.color], class: 'c-num' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName)), t.macroName], class: 'c-fn' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName, t.standard(t.variableName)], class: 'c-ty' },
  { tag: [t.propertyName, t.attributeName, t.labelName], class: 'c-pr' },
  { tag: [t.operator, t.punctuation, t.bracket, t.meta], class: 'c-pn' },
  { tag: t.inserted, class: 'c-str' }, { tag: t.deleted, class: 'c-del' },
])
const sourceColors = HighlightStyle.define([
  { tag: t.heading, class: 'm-h' }, { tag: t.strong, class: 'sj-strong' }, { tag: t.emphasis, class: 'sj-em' },
  { tag: [t.link, t.url], class: 'm-url' }, { tag: t.processingInstruction, class: 'c-com' }, { tag: t.monospace, class: 'c-str' }, { tag: t.quote, class: 'm-q' },
])

const md = markdown({
  base: markdownLanguage, addKeymap: false, extensions: syntaxExtensions, completeHTMLTags: false,
  codeLanguages: info => LanguageDescription.matchLanguageName(languages, info.split(/[\s{,:]/)[0], true),
})
ctx.parser = md.language.parser

const mode = new Compartment()
const live = [Prec.high(blockField), livePreview, tableFocus]
const source = [syntaxHighlighting(sourceColors), EditorView.editorAttributes.of({ class: 'sj-source' })]
let isSource = false, loading = false, view, side

const { toggleWrap, setBlock } = C
const block = (name, arg) => ({ run: setBlock(name, arg) })
const cmds = {
  bold: toggleWrap('**'), italic: toggleWrap('*'), strike: toggleWrap('~~'), highlight: toggleWrap('=='), code: toggleWrap('`'),
  link: C.insertLink(false), image: C.insertLink(true),
  h1: setBlock('heading', 1), h2: setBlock('heading', 2), h3: setBlock('heading', 3), h4: setBlock('heading', 4), h5: setBlock('heading', 5), h6: setBlock('heading', 6),
  paragraph: setBlock('paragraph'), bullet: setBlock('bullet'), ordered: setBlock('ordered'), task: setBlock('task'), quote: C.toggleQuote,
  codeblock: C.insertBlock('```\n\0\n```', 3), math: C.insertBlock('$$\n\0\n$$', 3), rule: C.insertBlock('---\n\n', 5),
  table: v => { C.insertTable(v); requestAnimationFrame(() => focusCell(v, v.state.doc.lineAt(v.state.selection.main.head).from, 0, 0)); return true },
  undo, redo, find: v => { openFind(v); return true }, replace: v => { openFind(v, true); return true }, findNext, findPrevious,
  source: () => { toggleSource(); return true }, outline: () => { post('outline', { on: side.toggle() }); return true },
}
const bind = (key, name) => ({ key, run: cmds[name], preventDefault: true })
const shortcuts = [
  bind('Mod-b', 'bold'), bind('Mod-i', 'italic'), bind('Mod-e', 'code'), bind('Mod-k', 'link'), bind('Mod-Shift-x', 'strike'), bind('Mod-Shift-h', 'highlight'),
  ...[1, 2, 3, 4, 5, 6].map(n => bind('Mod-' + n, 'h' + n)), bind('Mod-0', 'paragraph'),
  bind('Mod-Alt-u', 'bullet'), bind('Mod-Alt-o', 'ordered'), bind('Mod-Alt-x', 'task'), bind('Mod-Alt-q', 'quote'), bind('Mod-Alt-c', 'codeblock'), bind('Mod-Alt-b', 'math'), bind('Mod-Alt-t', 'table'),
  bind('Mod-/', 'source'), bind('Mod-f', 'find'), bind('Mod-Alt-f', 'replace'), bind('Mod-Shift-l', 'outline'),
]

const extensions = () => [
  engagement, history(), drawSelection({ cursorBlinkRate: 1060 }), dropCursor(), highlightSpecialChars(),
  EditorView.lineWrapping, indentUnit.of('  '), EditorState.tabSize.of(4), EditorState.allowMultipleSelections.of(true),
  md, syntaxHighlighting(codeColors), findPanel, placeholder('落笔…'),
  EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', 'aria-label': '文档' }),
  EditorState.phrases.of({ 'replaced $ matches': '已替换 $ 处', 'replaced match on line $': '已替换第 $ 行' }),
  mode.of(isSource ? source : live),
  Prec.high(keymap.of([...C.keys, ...shortcuts])), keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
  EditorView.updateListener.of(u => {
    if (!u.docChanged) return
    side?.changed()
    if (!loading) push(u.state.doc)
  }),
  EditorView.domEventHandlers({
    keydown(e, v) { if (!isSource && !e.metaKey && !e.ctrlKey && e.key.length === 1 && e.keyCode !== 229 && !e.isComposing) C.room.key(v); return false },
    compositionstart(e, v) { if (!isSource) C.room.start(v); return false },
    compositionend(e, v) { C.room.end(v); return false },
    paste(e, v) {
      if (!isSource) C.room.key(v)
      const f = [...e.clipboardData.files].find(f => /^image\//.test(f.type))
      if (!f || e.clipboardData.getData('text/plain')) return false
      sendImage(f); return true
    },
    drop(e, v) {
      const f = [...(e.dataTransfer?.files || [])].filter(f => /^image\//.test(f.type))
      if (!f.length) return false
      e.preventDefault(); const pos = v.posAtCoords({ x: e.clientX, y: e.clientY }); if (pos != null) v.dispatch({ selection: { anchor: pos } })
      f.forEach(sendImage); return true
    },
  }),
]
const sendImage = f => { const r = new FileReader(); r.onload = () => post('image', { data: r.result.split(',')[1], type: f.type, name: f.name || '' }); r.readAsDataURL(f) }

// 小文档随改随推；超大文档先报「已改动」，停顿后再推全文
let timer
function push(doc) {
  if (doc.length < 200000) return post('change', { text: doc.toString() })
  post('change'); clearTimeout(timer)
  timer = setTimeout(() => post('text', { text: view.state.doc.toString() }), 500)
}

function toggleSource() {
  isSource = !isSource
  const top = view.lineBlockAtHeight(view.scrollDOM.getBoundingClientRect().top - view.documentTop + 40).from
  view.dispatch({ effects: [mode.reconfigure(isSource ? source : live), EditorView.scrollIntoView(top, { y: 'start', yMargin: 40 })] })
  post('source', { on: isSource }); view.focus()
}

view = new EditorView({ state: EditorState.create({ doc: '', extensions: extensions() }), parent: document.getElementById('editor') })
side = outline(view)

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => view.dispatch({ effects: settle.of(null) }))
document.addEventListener('mousedown', e => { // 点空白处也能落笔
  if (e.target === view.scrollDOM || e.target.id === 'editor') { e.preventDefault(); view.focus(); const p = view.posAtCoords({ x: e.clientX, y: e.clientY }, false); view.dispatch({ selection: { anchor: p }, userEvent: 'select' }) }
})
document.addEventListener('click', e => { if (e.target.closest('a[href]')) e.preventDefault() })
view.scrollDOM.addEventListener('scroll', () => document.documentElement.classList.toggle('sj-scrolled', view.scrollDOM.scrollTop > 4), { passive: true })

window.SJ = {
  view,
  load({ text, dir, face, size, outline: ol }) {
    ctx.dir = dir; ctx.wasEngaged = ctx.gesture = false; loading = true
    SJ.style({ face, size })
    view.setState(EditorState.create({ doc: text, extensions: extensions() }))
    loading = false
    if (ol) side.toggle(true)
    view.focus()
    requestAnimationFrame(() => requestAnimationFrame(() => post('shown')))
  },
  style({ face, size }) {
    const s = document.documentElement
    if (face) s.dataset.face = face
    if (size) s.style.setProperty('--fs', size + 'px')
    view.requestMeasure()
  },
  setDir(dir) { ctx.dir = dir },
  // 文件被别的程序改动：只替换变化的片段，保住光标与滚动位置
  reload(text) {
    const old = view.state.doc.toString(); if (old === text) return
    let a = 0, b = 0; const n = Math.min(old.length, text.length)
    while (a < n && old[a] === text[a]) a++
    while (b < n - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++
    loading = true
    view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, annotations: Transaction.addToHistory.of(false) })
    loading = false
  },
  text() { return view.state.doc.toString() },
  cmd(name) { cmds[name]?.(view) },
  tableMenu,
  insertImage(path, alt) {
    const r = view.state.selection.main, s = `![${alt}](${path.replace(/[\s()<>%#?]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))})`
    view.dispatch({ changes: { from: r.from, to: r.to, insert: s }, selection: { anchor: r.from + s.length }, userEvent: 'input' })
  },
}
post('ready')
