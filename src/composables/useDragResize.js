import { onUnmounted, ref } from 'vue'

/**
 * Resizes something by dragging a handle, nudging it from the keyboard, or resetting it, keeping its size within
 * bounds and committing it, e.g. to storage, once the drag ends or a nudge or reset lands.
 *
 * The drag follows the pointer on the window, so it carries on when the pointer leaves the handle, and the pointer is
 * captured so the page underneath sees none of it.
 *
 * @param {Object} options
 * @param {import('vue').Ref<number>} options.size - The size the handle changes.
 * @param {'x'|'y'} [options.axis='x'] - The pointer coordinate that drives the size.
 * @param {(size: number) => number} [options.clamp] - Keeps a size within bounds; sizes are kept as given by default.
 * @param {(position: number) => number|null} [options.fromPointer] - Gets the size from the pointer's position, for a
 *   handle that sits where the size ends, or null to leave the size as it is. By default the size follows the
 *   pointer's movement since the drag started.
 * @param {(size: number) => void} [options.onCommit] - Called with the size once a drag ends, or a nudge or reset lands.
 * @param {'currentTarget'|'target'} [options.captureOn='currentTarget'] - The element of the pointerdown event that
 *   captures the pointer: the handle, or what was pressed inside it.
 * @returns {{isDragging: import('vue').Ref<boolean>, start: (event: PointerEvent) => void,
 *   nudge: (delta: number) => void, reset: (size: number) => void}}
 */
export function useDragResize({
  size,
  axis = 'x',
  clamp = (value) => value,
  fromPointer = null,
  onCommit = () => {},
  captureOn = 'currentTarget',
}) {
  const isDragging = ref(false)
  const coordinate = axis === 'y' ? 'clientY' : 'clientX'
  let startPosition = 0
  let startSize = 0

  function onMove(event) {
    if (!isDragging.value) return
    const position = event[coordinate]
    const next = fromPointer ? fromPointer(position) : startSize + (position - startPosition)
    if (next !== null && next !== undefined) size.value = clamp(next)
  }

  function stop() {
    if (!isDragging.value) return
    isDragging.value = false
    window.removeEventListener('pointermove', onMove)
    onCommit(size.value)
  }

  /**
   * Starts a drag from a pointerdown on the handle.
   *
   * @param {PointerEvent} event
   */
  function start(event) {
    isDragging.value = true
    startPosition = event[coordinate]
    startSize = size.value
    event[captureOn]?.setPointerCapture?.(event.pointerId)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stop, { once: true })
  }

  /**
   * Changes the size by a step, e.g. from an arrow key.
   *
   * @param {number} delta
   */
  function nudge(delta) {
    size.value = clamp(size.value + delta)
    onCommit(size.value)
  }

  /**
   * Sets the size back, e.g. to its default on a double-click.
   *
   * @param {number} value
   */
  function reset(value) {
    size.value = clamp(value)
    onCommit(size.value)
  }

  onUnmounted(() => {
    window.removeEventListener('pointermove', onMove)
  })

  return { isDragging, start, nudge, reset }
}
