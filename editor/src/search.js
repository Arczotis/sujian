// 查找 / 替换面板
import { search, SearchQuery, setSearchQuery, getSearchQuery, findNext, findPrevious, replaceNext, replaceAll, closeSearchPanel, openSearchPanel, selectMatches } from '@codemirror/search'
import { runScopeHandlers } from '@codemirror/view'
import { engage } from './active.js'
import { ctx } from './env.js'

const html = `<div class="sj-find-row"><input class="sj-q" placeholder="查找" spellcheck="false"><span class="sj-count"></span>
<button data-k="case" title="区分大小写">Aa</button><button data-k="re" title="正则表达式">.*</button>
<button data-k="prev" title="上一个 ⇧⌘G" class="sj-chev sj-up"></button><button data-k="next" title="下一个 ⌘G" class="sj-chev"></button><button data-k="close" title="关闭 esc" class="sj-x"></button></div>
<div class="sj-find-row sj-rep"><input class="sj-r" placeholder="替换为" spellcheck="false"><button data-k="one">替换</button><button data-k="all">全部</button></div>`

let panel
function create(view) {
  const dom = document.createElement('div')
  dom.className = 'sj-find'; dom.innerHTML = html
  const $ = s => dom.querySelector(s), q = $('.sj-q'), r = $('.sj-r'), count = $('.sj-count')
  let cs = false, re = false
  const commit = () => view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: q.value, replace: r.value, caseSensitive: cs, regexp: re, literal: !re })) })
  const tally = () => {
    const query = getSearchQuery(view.state)
    if (!query.search) { count.textContent = ''; return }
    if (!query.valid) { count.textContent = '无效'; return }
    let n = 0, cur = 0; const { from, to } = view.state.selection.main
    const it = query.getCursor(view.state)
    for (let x = it.next(); !x.done && n < 5000; x = it.next()) { n++; if (x.value.from === from && x.value.to === to) cur = n }
    count.textContent = n ? `${cur || '–'} / ${n}${n >= 5000 ? '+' : ''}` : '无结果'
  }
  const jump = () => { // 输入时就近跳到第一个匹配
    const query = getSearchQuery(view.state); if (!query.valid || !query.search) return
    const start = view.state.selection.main.from
    let x = query.getCursor(view.state, start).next(); if (x.done) x = query.getCursor(view.state).next()
    if (!x.done) view.dispatch({ selection: { anchor: x.value.from, head: x.value.to }, scrollIntoView: true, userEvent: 'select.search' })
  }
  q.addEventListener('input', () => { commit(); jump() }); r.addEventListener('input', commit)
  const act = {
    case(b) { cs = !cs; b.classList.toggle('sj-on', cs); commit(); jump() }, re(b) { re = !re; b.classList.toggle('sj-on', re); commit(); jump() },
    prev: () => findPrevious(view), next: () => findNext(view), close: () => closeSearchPanel(view), one: () => replaceNext(view), all: () => replaceAll(view),
  }
  dom.addEventListener('mousedown', e => { const b = e.target.closest('button'); if (b) { e.preventDefault(); act[b.dataset.k](b) } })
  dom.addEventListener('keydown', e => {
    if (e.isComposing) return
    if (e.key === 'Enter') { e.preventDefault(); e.target === r ? replaceNext(view) : (e.shiftKey ? findPrevious : findNext)(view) }
    else if (runScopeHandlers(view, e, 'search-panel')) e.preventDefault()
  })
  panel = { dom, q, r }
  return {
    dom, top: true,
    mount() {
      const s = getSearchQuery(view.state); ctx.keepEngaged = true
      const sel = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)
      q.value = sel && !sel.includes('\n') ? sel : s.search; r.value = s.replace
      queueMicrotask(() => { view.dispatch({ effects: engage.of(true) }); commit(); q.focus(); q.select() })   // 挂载发生在更新过程中，不能立即再派发
    },
    update(u) { if (u.docChanged || u.selectionSet || u.transactions.some(t => t.effects.some(e => e.is(setSearchQuery)))) tally() },
    destroy() { ctx.keepEngaged = false },
  }
}
export const findPanel = search({ top: true, createPanel: create })
export function openFind(view, replace) {
  openSearchPanel(view)
  requestAnimationFrame(() => { panel.dom.classList.toggle('sj-replacing', !!replace); panel.q.focus(); panel.q.select() })
}
export { findNext, findPrevious }
