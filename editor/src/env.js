// 与原生外壳的桥、文档上下文、按需加载的重型库
export const ctx = { dir: null, parser: null }

const handler = window.webkit?.messageHandlers?.sj
export const post = (t, data = {}) => handler ? handler.postMessage({ t, ...data }) : console.debug('[native]', t, data)

export function resolveSrc(src) {
  if (!src) return ''
  if (/^(https?|data):/i.test(src)) return src
  let p = src.replace(/^file:\/\//i, '')
  try { p = decodeURIComponent(p) } catch { /* 原样使用 */ }
  p = p.replace(/[?#].*$/, m => (/\.\w+$/.test(m) ? m : ''))
  if (!p.startsWith('/')) {
    if (p.startsWith('~')) return ''
    if (!ctx.dir) return ''
    p = ctx.dir + '/' + p
  }
  return 'mdfile://local' + p.split('/').map(encodeURIComponent).join('/')
}

let katexMod, katexP
export const katexReady = () => katexMod
export function loadKatex() {
  return katexP ??= (async () => {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'katex/katex.min.css' })
    document.head.append(link)
    katexMod = (await import('katex')).default
    return katexMod
  })()
}

export function renderMath(el, tex, displayMode, done) {
  const go = k => {
    try { k.render(tex, el, { displayMode, throwOnError: true, strict: false }) }
    catch (e) { el.textContent = tex; el.classList.add('sj-error'); el.title = String(e.message || e) }
    done?.()
  }
  if (katexMod) go(katexMod); else loadKatex().then(go)
}

let mermaidP, mid = 0
const mcache = new Map()
export const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches
export async function renderMermaid(code) {
  const css = getComputedStyle(document.documentElement)
  const v = n => css.getPropertyValue(n).trim()
  const key = isDark() + '\0' + code
  if (mcache.has(key)) return mcache.get(key)
  const m = await (mermaidP ??= import('mermaid').then(x => x.default))
  m.initialize({
    startOnLoad: false, securityLevel: 'strict', theme: 'base', fontFamily: v('--sans'),
    themeVariables: {
      darkMode: isDark(), background: v('--paper'), fontSize: '14px',
      primaryColor: v('--wash-solid'), primaryTextColor: v('--ink'), primaryBorderColor: v('--ink-4'),
      secondaryColor: v('--wash-solid'), tertiaryColor: v('--paper'), lineColor: v('--ink-3'), textColor: v('--ink'),
      noteBkgColor: v('--wash-solid'), noteBorderColor: v('--ink-4'), noteTextColor: v('--ink-2'),
      actorBkg: v('--wash-solid'), actorBorder: v('--ink-4'), clusterBkg: v('--paper'), clusterBorder: v('--line'),
    },
  })
  const id = 'sj-m' + ++mid
  try {
    const { svg } = await m.render(id, code)
    if (mcache.size > 60) mcache.clear()
    mcache.set(key, svg)
    return svg
  } finally { document.getElementById('d' + id)?.remove() }
}
