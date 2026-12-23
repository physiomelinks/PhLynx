/**
 * The instance editor's two panes: the share of the width the left one takes, dragged on the divider between them
 * and kept for next time, and the right one collapsed out of the way.
 */

import { computed, ref } from 'vue'

import { useDragResize } from './useDragResize'
import { clamp } from '../utils/misc'
import { readStored, writeStored } from '../utils/storage'

const SPLIT_STORAGE_KEY = 'instanceEditorDialog.leftPanePercent'
const DEFAULT_LEFT_PERCENT = 55
const MIN_LEFT_PERCENT = 38
const MAX_LEFT_PERCENT = 55

/**
 * The split between the two panes.
 *
 * @returns {{editorGridRef: import('vue').Ref, rightCollapsed: import('vue').Ref<boolean>, leftPaneStyle:
 *   import('vue').ComputedRef<Object>, dragging: import('vue').Ref<boolean>, startResize: Function, nudgeSplit:
 *   Function, resetSplit: Function, toggleRightPanel: Function}} editorGridRef: the grid the panes are in, for the
 *   template's ref.
 */
export function useSplitPane() {
  function loadStoredSplit() {
    const stored = Number(readStored(SPLIT_STORAGE_KEY))
    if (Number.isFinite(stored) && stored >= MIN_LEFT_PERCENT && stored <= MAX_LEFT_PERCENT) {
      return stored
    }
    return DEFAULT_LEFT_PERCENT
  }

  const editorGridRef = ref(null)
  const leftPercent = ref(loadStoredSplit())
  const rightCollapsed = ref(false)

  const leftPaneStyle = computed(() => {
    if (rightCollapsed.value) return { flex: '1 1 auto' }
    return { flex: `0 0 ${leftPercent.value}%` }
  })

  /**
   * Gets the left pane's share of the grid with the divider at a pointer's x.
   *
   * @param {number} clientX
   * @returns {number|null} Null while the grid has no width.
   */
  function splitAtClientX(clientX) {
    const grid = editorGridRef.value
    if (!grid) return null
    const rect = grid.getBoundingClientRect()
    if (!rect.width) return null
    return ((clientX - rect.left) / rect.width) * 100
  }

  const {
    isDragging: dragging,
    start: startSplitDrag,
    nudge: nudgeSplit,
    reset: resetSplitTo,
  } = useDragResize({
    size: leftPercent,
    clamp: (percent) => clamp(percent, MIN_LEFT_PERCENT, MAX_LEFT_PERCENT),
    fromPointer: splitAtClientX,
    onCommit: (percent) => writeStored(SPLIT_STORAGE_KEY, percent),
  })

  function startResize(event) {
    if (rightCollapsed.value) return
    startSplitDrag(event)
  }

  const resetSplit = () => resetSplitTo(DEFAULT_LEFT_PERCENT)

  function toggleRightPanel() {
    rightCollapsed.value = !rightCollapsed.value
  }

  return {
    editorGridRef,
    rightCollapsed,
    leftPaneStyle,
    dragging,
    startResize,
    nudgeSplit,
    resetSplit,
    toggleRightPanel,
  }
}
