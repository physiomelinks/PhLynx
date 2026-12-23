/**
 * Maps a keydown event to an undo or redo request: Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and
 * Ctrl/Cmd+Y redo. Ignores whether there is anything to undo or redo.
 *
 * @param {KeyboardEvent} event
 * @returns {'undo'|'redo'|null}
 */
export function getUndoRedoAction(event) {
  const isCtrl = event.ctrlKey || event.metaKey
  const isShift = event.shiftKey
  const key = event.key.toLowerCase()

  if (isCtrl && !isShift && key === 'z') return 'undo'
  if (isCtrl && isShift && key === 'z') return 'redo'
  if (isCtrl && key === 'y') return 'redo'
  return null
}

/**
 * Whether a workspace keyboard shortcut should be left alone: the user is typing in an input, a dialog is
 * open (shortcuts would act on the workspace behind it), or focus is inside a CodeMirror editor, which edits
 * in a focusable div rather than an INPUT/TEXTAREA.
 *
 * @param {KeyboardEvent} event
 * @param {boolean} dialogOpen
 * @returns {boolean}
 */
export function shouldIgnoreShortcut(event, dialogOpen) {
  if (['INPUT', 'TEXTAREA'].includes(event.target.tagName)) return true
  if (dialogOpen) return true
  if (event.target.closest('.cm-editor')) return true
  return false
}

/**
 * Runs every shortcut a keydown matches, in the order given: each one's `when` is read once the ones before it have
 * run, so an earlier shortcut can change what a later one finds. A match stops the key's default action unless it
 * says to keep it.
 *
 * @param {KeyboardEvent} event
 * @param {Array<{when: (event: KeyboardEvent) => boolean, run: () => void, keepDefault?: boolean}>} shortcuts
 */
export function runShortcuts(event, shortcuts) {
  for (const { when, run, keepDefault = false } of shortcuts) {
    if (!when(event)) continue
    if (!keepDefault) event.preventDefault()
    run()
  }
}
