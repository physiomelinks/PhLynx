import { describe, expect, it, vi } from 'vitest'

import { getUndoRedoAction, runShortcuts, shouldIgnoreShortcut } from '../../../src/utils/keyboard.js'

describe('getUndoRedoAction', () => {
  const key = (k, mods = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, ...mods })

  it('maps Ctrl/Cmd+Z to undo', () => {
    expect(getUndoRedoAction(key('z', { ctrlKey: true }))).toBe('undo')
    expect(getUndoRedoAction(key('z', { metaKey: true }))).toBe('undo')
  })

  it('maps Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y to redo', () => {
    expect(getUndoRedoAction(key('z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(getUndoRedoAction(key('y', { metaKey: true }))).toBe('redo')
    expect(getUndoRedoAction(key('Y', { ctrlKey: true }))).toBe('redo')
  })

  it('maps Ctrl/Cmd+Shift+Z to redo when the browser reports an uppercase key', () => {
    expect(getUndoRedoAction(key('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(getUndoRedoAction(key('Z', { metaKey: true, shiftKey: true }))).toBe('redo')
  })

  it('ignores keys without a modifier and other shortcuts', () => {
    expect(getUndoRedoAction(key('z'))).toBeNull()
    expect(getUndoRedoAction(key('y'))).toBeNull()
    expect(getUndoRedoAction(key('c', { ctrlKey: true }))).toBeNull()
  })
})

describe('shouldIgnoreShortcut', () => {
  const eventOn = (tagName, closest = () => null) => ({ target: { tagName, closest } })

  it('ignores shortcuts typed in inputs and textareas', () => {
    expect(shouldIgnoreShortcut(eventOn('INPUT'), false)).toBe(true)
    expect(shouldIgnoreShortcut(eventOn('TEXTAREA'), false)).toBe(true)
  })

  it('ignores shortcuts while a dialog is open', () => {
    expect(shouldIgnoreShortcut(eventOn('DIV'), true)).toBe(true)
  })

  it('ignores shortcuts inside a CodeMirror editor', () => {
    const closest = vi.fn((selector) => (selector === '.cm-editor' ? {} : null))

    expect(shouldIgnoreShortcut(eventOn('DIV', closest), false)).toBe(true)
    expect(closest).toHaveBeenCalledWith('.cm-editor')
  })

  it('lets other shortcuts through', () => {
    expect(shouldIgnoreShortcut(eventOn('DIV'), false)).toBe(false)
  })

  it('decides on the tag and the dialog before looking for an editor', () => {
    const closest = vi.fn()

    expect(shouldIgnoreShortcut(eventOn('INPUT', closest), false)).toBe(true)
    expect(shouldIgnoreShortcut(eventOn('DIV', closest), true)).toBe(true)
    expect(closest).not.toHaveBeenCalled()
  })
})

describe('runShortcuts', () => {
  const keydown = (key) => ({ key, preventDefault: vi.fn() })

  it('runs every shortcut a key matches, in order, stopping its default action', () => {
    const ran = []
    const event = keydown('a')
    runShortcuts(event, [
      { when: (e) => e.key === 'a', run: () => ran.push('first') },
      { when: (e) => e.key === 'b', run: () => ran.push('other') },
      { when: (e) => e.key === 'a', run: () => ran.push('second') },
    ])
    expect(ran).toEqual(['first', 'second'])
    expect(event.preventDefault).toHaveBeenCalledTimes(2)
  })

  it('reads each one’s condition once the ones before it have run', () => {
    let canRedo = false
    const ran = []
    runShortcuts(keydown('z'), [
      { when: () => !canRedo, run: () => (canRedo = true) },
      { when: () => canRedo, run: () => ran.push('redo') },
    ])
    expect(ran).toEqual(['redo'])
  })

  it('keeps the default action where a shortcut says to, and leaves it where none matches', () => {
    const kept = keydown('Escape')
    runShortcuts(kept, [{ when: () => true, run: () => {}, keepDefault: true }])
    expect(kept.preventDefault).not.toHaveBeenCalled()
    const unmatched = keydown('q')
    runShortcuts(unmatched, [{ when: () => false, run: () => {} }])
    expect(unmatched.preventDefault).not.toHaveBeenCalled()
  })
})
