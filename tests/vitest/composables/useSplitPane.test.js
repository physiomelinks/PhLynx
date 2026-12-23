import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSplitPane } from '../../../src/composables/useSplitPane.js'
import { createMemoryStorage } from '../helpers/memoryStorage.js'

const KEY = 'instanceEditorDialog.leftPanePercent'
let storage = null

beforeEach(() => {
  storage = createMemoryStorage()
  vi.stubGlobal('localStorage', storage)
})
afterEach(() => vi.unstubAllGlobals())

describe('useSplitPane', () => {
  it('starts at the split kept last time, or the default where none was or it is out of range', () => {
    expect(useSplitPane().leftPaneStyle.value).toEqual({ flex: '0 0 55%' })
    storage.setItem(KEY, '42')
    expect(useSplitPane().leftPaneStyle.value).toEqual({ flex: '0 0 42%' })
    storage.setItem(KEY, '20')
    expect(useSplitPane().leftPaneStyle.value).toEqual({ flex: '0 0 55%' })
  })

  it('nudges the split within its range, keeping it, and resets it to the default', () => {
    storage.setItem(KEY, '40')
    const { leftPaneStyle, nudgeSplit, resetSplit } = useSplitPane()
    nudgeSplit(-4)
    expect(leftPaneStyle.value).toEqual({ flex: '0 0 38%' })
    expect(storage.getItem(KEY)).toBe('38')
    resetSplit()
    expect(leftPaneStyle.value).toEqual({ flex: '0 0 55%' })
  })

  it('lets the left pane take the width while the right one is collapsed, which no drag starts from', () => {
    const { leftPaneStyle, rightCollapsed, toggleRightPanel, startResize, dragging } = useSplitPane()
    toggleRightPanel()
    expect(rightCollapsed.value).toBe(true)
    expect(leftPaneStyle.value).toEqual({ flex: '1 1 auto' })
    startResize({ clientX: 10, pointerId: 1, currentTarget: null, preventDefault() {} })
    expect(dragging.value).toBe(false)
    toggleRightPanel()
    expect(leftPaneStyle.value).toEqual({ flex: '0 0 55%' })
  })
})
