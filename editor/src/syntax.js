// Markdown 语法扩展：front matter、$数学$、==高亮==、[^脚注]
import { Tag, tags as t } from '@lezer/highlight'

const FrontMatter = {
  defineNodes: [{ name: 'FrontMatter', block: true }],
  parseBlock: [{
    name: 'FrontMatter',
    before: 'HorizontalRule',
    parse(cx, line) {
      if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text)) return false
      const head = cx.input.read(0, Math.min(cx.input.length, 16384))
      const m = /^---[ \t]*\n(?:[^\n]*\n)*?(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(head)
      if (!m) return false
      const end = m[0].length
      while (cx.lineStart + line.text.length < end && cx.nextLine()) { /* 前进到结尾 */ }
      cx.nextLine()
      cx.addElement(cx.elt('FrontMatter', 0, end))
      return true
    },
  }],
}

const MathExt = {
  defineNodes: [{ name: 'MathBlock', block: true }, 'InlineMath', 'MathMark'],
  parseBlock: [{
    name: 'MathBlock',
    before: 'FencedCode',
    parse(cx, line) {
      if (line.next !== 36 || line.text.slice(line.pos, line.pos + 2) !== '$$') return false
      const start = cx.lineStart + line.pos
      const rest = line.text.slice(line.pos + 2)
      let end = cx.lineStart + line.text.length
      if (/\S.*\$\$\s*$/.test(rest)) {
        cx.nextLine()
      } else {
        if (rest.includes('$$')) return false
        while (cx.nextLine()) {
          end = cx.lineStart + line.text.length
          if (/\$\$\s*$/.test(line.text)) { cx.nextLine(); break }
        }
      }
      cx.addElement(cx.elt('MathBlock', start, end))
      return true
    },
    endLeaf: (_, line) => line.next === 36 && /^\$\$/.test(line.text.slice(line.pos)),
  }],
  parseInline: [{
    name: 'InlineMath',
    before: 'Escape',
    parse(cx, next, pos) {
      if (next !== 36 || cx.char(pos + 1) === 36) return -1
      const m = /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(cx.slice(pos, cx.end))
      if (!m) return -1
      const to = pos + m[0].length
      return cx.addElement(cx.elt('InlineMath', pos, to, [
        cx.elt('MathMark', pos, pos + 1), cx.elt('MathMark', to - 1, to)]))
    },
  }],
}

const hlDelim = { resolve: 'Highlight', mark: 'HighlightMark' }
const Highlight = {
  defineNodes: ['Highlight', 'HighlightMark'],
  parseInline: [{
    name: 'Highlight',
    after: 'Emphasis',
    parse(cx, next, pos) {
      if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1
      const before = cx.slice(pos - 1, pos), after = cx.slice(pos + 2, pos + 3)
      return cx.addDelimiter(hlDelim, pos, pos + 2, !/^\s?$/.test(after), !/^\s?$/.test(before))
    },
  }],
}

const Footnote = {
  defineNodes: ['FootnoteRef'],
  parseInline: [{
    name: 'FootnoteRef',
    before: 'Link',
    parse(cx, next, pos) {
      if (next !== 91 || cx.char(pos + 1) !== 94) return -1
      const m = /^\[\^[^\]\s]+\]/.exec(cx.slice(pos, cx.end))
      return m ? cx.addElement(cx.elt('FootnoteRef', pos, pos + m[0].length)) : -1
    },
  }],
}

export const syntaxExtensions = [FrontMatter, MathExt, Highlight, Footnote]
