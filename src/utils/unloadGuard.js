/**
 * Whether an unload would lose work: the workspace holds something, and has changed since it was saved or loaded.
 *
 * @param {{ hasContent: boolean, isAtSaved: boolean }} state
 * @returns {boolean}
 */
export const isUnloadGuarded = ({ hasContent, isAtSaved }) => hasContent && !isAtSaved

/**
 * Asks before the page unloads while a guard holds. The browser shows its own prompt.
 *
 * @param {() => boolean} isGuarded
 * @param {Object} [target=window]
 * @returns {Function} Removes the guard.
 */
export function installUnloadGuard(isGuarded, target = window) {
  const onBeforeUnload = (event) => {
    if (!isGuarded()) return
    event.preventDefault()
    // Older browsers show the prompt only for a returnValue.
    event.returnValue = ''
  }
  target.addEventListener('beforeunload', onBeforeUnload)
  return () => target.removeEventListener('beforeunload', onBeforeUnload)
}
