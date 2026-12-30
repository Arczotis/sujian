// 「光标是否正落在某段语法里」——决定显示标记还是显示渲染结果
import { StateEffect, StateField } from '@codemirror/state'

export const engage = StateEffect.define()   // true/false：用户是否正在编辑
export const settle = StateEffect.define()   // 鼠标松开后再统一刷新，避免拖选时版面跳动

export const engaged = StateField.define({
  create: () => false,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(engage)) v = e.value
    return v
  },
})

export function touches(state, from, to) {
  if (!state.field(engaged, false)) return false
  return state.selection.ranges.some(r => r.head >= from && r.head <= to)
}
export const isDragging = tr => tr.isUserEvent('select.pointer')
export const settled = tr => tr.effects.some(e => e.is(settle) || e.is(engage))
