import { describe, expect, it, vi } from 'vitest'

import { getUndoRedoAction, shouldIgnoreShortcut } from '../../../src/utils/keyboard.js'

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
