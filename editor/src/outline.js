// 大纲与字数
import { EditorView } from '@codemirror/view'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { IterMode } from '@lezer/common'
import { renderInline } from './inline.js'
import { ctx } from './env.js'

export function headings(state) {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) || syntaxTree(state), out = []
  tree.iterate({ mode: IterMode.IgnoreMounts, enter(n) {
    const m = /^(ATX|Setext)Heading(\d)$/.exec(n.name)
    if (!m) return /Document|Blockquote|List/.test(n.name)
    let text = state.sliceDoc(n.from, n.to)
    text = m[1] === 'ATX' ? text.replace(/^#+[ \t]*/, '').replace(/[ \t]+#+[ \t]*$/, '') : text.replace(/\n[^\n]*$/, '')
    if (text.trim()) out.push({ level: +m[2], text, from: n.from })
    return false
  } })
  return out
}
export function countWords(s) {
  const cjk = (s.match(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g) || []).length
  const latin = (s.replace(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g, ' ').match(/[\p{L}\p{N}]+(?:['’_-][\p{L}\p{N}]+)*/gu) || []).length
  return cjk + latin
}

const plain = s => { const d = document.createElement('div'); d.append(renderInline(s.replace(/\$/g, ''))); return d.textContent }

export function outline(view) {
  const nav = document.getElementById('outline'), list = nav.querySelector('ol'), foot = nav.querySelector('footer')
  let items = [], timer, open = false
  const refresh = () => {
    if (!open) return
    items = headings(view.state)
    const base = Math.min(...items.map(i => i.level), 6)
    list.replaceChildren(...items.map((h, i) => {
      const li = document.createElement('li'), a = document.createElement('a')
      a.textContent = plain(h.text); a.style.setProperty('--d', h.level - base); a.dataset.i = i; a.title = a.textContent
      li.append(a); return li
    }))
    nav.classList.toggle('sj-none', !items.length)
    const doc = view.state.doc.toString(), n = countWords(doc)
    foot.textContent = `${n.toLocaleString()} 字` + (n > 300 ? `　约 ${Math.max(1, Math.round(n / 400))} 分钟` : '')
    follow()
  }
  const follow = () => {
    if (!open || !items.length) return
    const top = view.scrollDOM.getBoundingClientRect().top - view.documentTop + 96
    const atEnd = view.scrollDOM.scrollTop < 4
    const pos = atEnd ? items[0].from : view.lineBlockAtHeight(top).from
    let cur = 0
    for (let i = 0; i < items.length && items[i].from <= pos; i++) cur = i
    list.querySelectorAll('a').forEach((a, i) => a.classList.toggle('sj-cur', i === cur))
    list.querySelector('.sj-cur')?.scrollIntoView({ block: 'nearest' })
  }
  const go = h => {
    view.dispatch({ selection: { anchor: view.state.doc.lineAt(h.from).to }, effects: EditorView.scrollIntoView(h.from, { y: 'start', yMargin: 28 }) }); view.focus()
  }
  list.addEventListener('mousedown', e => { const a = e.target.closest('a[data-i]'); if (a) { e.preventDefault(); const h = headings(view.state)[+a.dataset.i]; if (h) go(h) } })
  let raf; view.scrollDOM.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(follow) }, { passive: true })
  ctx.gotoAnchor = id => {
    const slug = s => { return plain(s).toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-') }
    const h = headings(view.state).find(h => slug(h.text) === id.toLowerCase()); if (h) go(h)
  }
  return {
    changed() { clearTimeout(timer); timer = setTimeout(refresh, 250) },
    toggle(v = !open) { open = v; document.documentElement.classList.toggle('sj-outline', open); refresh(); view.requestMeasure(); return open },
  }
}
