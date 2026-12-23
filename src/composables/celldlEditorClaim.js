/**
 * Which pane holds the CellDL editor (see useCelldlEditorHost), whether the user works in it, and the gate that keeps
 * the editor's window keys from acting while they don't.
 */

import { computed, ref, shallowRef } from 'vue'

/** The keys the editor handles on the window: undo and redo, deleting, and cancelling a path. */
const GATED_KEYS = new Set(['Backspace', 'Delete', 'Escape'])

/**
 * Checks whether a key is one the editor acts on wherever focus is.
 *
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function isEditorKey(event) {
  if (GATED_KEYS.has(event.key)) return true
  const key = event.key?.toLowerCase()
  return !!(event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')
}

/**
 * The editor's claim by a pane.
 *
 * @returns {{isRequested: import('vue').Ref<boolean>, target: import('vue').ShallowRef<HTMLElement|null>, isActive:
 *   import('vue').ComputedRef<boolean>, isEngaged: import('vue').Ref<boolean>, claim: Function, release: Function,
 *   tellPane: (event: Object) => void, onPointerOrFocus: (event: Event) => void, onKeyDown: (event: KeyboardEvent) =>
 *   void}}
 */
export function createEditorClaim() {
  /** Whether a pane has asked for the editor, which mounts the host. */
  const isRequested = ref(false)
  /** The claiming pane's element, or null while parked. */
  const target = shallowRef(null)
  const isActive = computed(() => target.value !== null)
  /**
   * Whether the user is working in the claiming pane: the last pointer press or focus landed in it. The editor
   * takes no focus of its own, so a press counts until focus moves elsewhere.
   */
  const isEngaged = ref(false)
  // Where the user works in the claiming pane: its editor's element, or an area around it, such as its status line.
  let engagedArea = null
  // The claiming pane's handler for the editor's viewer events (select, unselect, active, unactive).
  let eventHandler = null

  /**
   * Shows the editor in a pane, mounting it on first use.
   *
   * @param {HTMLElement} element
   * @param {(event: {type: string, component?: {id: string, info?: Object}}) => void} [onEvent] - Hears
   *   the editor's viewer events while the pane holds it.
   * @param {HTMLElement} [area] - Where working engages the editor, such as the pane with its status line, so Undo
   *   after its Reorganise button works; the editor's element by default.
   */
  function claim(element, onEvent = null, area = element) {
    isRequested.value = true
    isEngaged.value = false
    target.value = element
    engagedArea = area
    eventHandler = onEvent
  }

  /**
   * Parks the editor again, if the pane still holds it. The diagram is kept, never closed.
   *
   * @param {HTMLElement} element
   */
  function release(element) {
    if (target.value !== element) return
    target.value = null
    engagedArea = null
    isEngaged.value = false
    eventHandler = null
  }

  /**
   * Tells the claiming pane of a viewer event.
   *
   * @param {Object} event
   */
  function tellPane(event) {
    eventHandler?.(event)
  }

  /**
   * Follows where the user works: a pointer press or focus inside the claiming pane engages it, anywhere else
   * disengages it. A context menu, which the editor opens on the body, belongs to wherever it was opened.
   *
   * @param {Event} event
   */
  function onPointerOrFocus(event) {
    if (event.target?.closest?.('.p-contextmenu')) return
    isEngaged.value = !!target.value && !!engagedArea?.contains(event.target)
  }

  /**
   * Stops the editor's keys reaching its window listeners unless the user works in the claiming pane, so a parked
   * editor never undoes or deletes. It listens on the document, which the window hears after, and leaves the
   * event to every other listener there; PhLynx's own shortcuts listen on the document, or on the window for keys
   * the gate passes.
   *
   * @param {KeyboardEvent} event
   */
  function onKeyDown(event) {
    if (isEditorKey(event) && !isEngaged.value) event.stopPropagation()
  }

  return { isRequested, target, isActive, isEngaged, claim, release, tellPane, onPointerOrFocus, onKeyDown }
}
