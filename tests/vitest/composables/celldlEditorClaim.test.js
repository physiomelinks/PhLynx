import { describe, expect, it, vi } from 'vitest'

import { createEditorClaim, isEditorKey } from '../../../src/composables/celldlEditorClaim.js'

describe('createEditorClaim', () => {
  it('is held by the pane that claims it until that pane releases it', () => {
    const claim = createEditorClaim()
    const pane = document.createElement('div')
    const other = document.createElement('div')
    claim.claim(pane)
    expect(claim.isRequested.value).toBe(true)
    expect(claim.isActive.value).toBe(true)

    claim.release(other)
    expect(claim.target.value).toBe(pane)
    claim.release(pane)
    expect(claim.isActive.value).toBe(false)
    expect(claim.isRequested.value).toBe(true)
  })

  it('tells only the claiming pane of viewer events', () => {
    const claim = createEditorClaim()
    const onEvent = vi.fn()
    const pane = document.createElement('div')
    claim.claim(pane, onEvent)
    claim.tellPane({ type: 'select' })
    claim.release(pane)
    claim.tellPane({ type: 'unselect' })
    expect(onEvent.mock.calls).toEqual([[{ type: 'select' }]])
  })

  it('engages on a press in its area, and gates the editor’s keys otherwise', () => {
    const claim = createEditorClaim()
    const area = document.createElement('div')
    const pane = document.createElement('div')
    area.append(pane)
    const outside = document.createElement('div')
    claim.claim(pane, null, area)

    const undo = () => ({ key: 'z', metaKey: true, stopPropagation: vi.fn() })
    const parked = undo()
    claim.onKeyDown(parked)
    expect(parked.stopPropagation).toHaveBeenCalled()

    claim.onPointerOrFocus({ target: area })
    expect(claim.isEngaged.value).toBe(true)
    const working = undo()
    claim.onKeyDown(working)
    expect(working.stopPropagation).not.toHaveBeenCalled()

    claim.onPointerOrFocus({ target: outside })
    expect(claim.isEngaged.value).toBe(false)
  })

  it('leaves engagement as it is for a press in a context menu', () => {
    const claim = createEditorClaim()
    const pane = document.createElement('div')
    claim.claim(pane)
    claim.onPointerOrFocus({ target: pane })
    const menu = document.createElement('div')
    menu.className = 'p-contextmenu'
    claim.onPointerOrFocus({ target: menu })
    expect(claim.isEngaged.value).toBe(true)
  })

  it('gates undo, redo, delete and escape only', () => {
    expect(isEditorKey({ key: 'Delete' })).toBe(true)
    expect(isEditorKey({ key: 'y', ctrlKey: true })).toBe(true)
    expect(isEditorKey({ key: 'a' })).toBe(false)
  })
})
