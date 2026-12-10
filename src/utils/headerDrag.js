// What in a header is a control to use rather than a handle to drag the window by.
const CONTROLS = 'button, a, input, select, textarea, [role="combobox"], [role="switch"], [role="listbox"], .p-select'

/**
 * Starts dragging a fixed window by its header, from a press on the header. The pointer is captured and the press's
 * default (selecting text, or the browser's own drag of what is under it) prevented, so nothing else on the page can
 * take the drag over, as the views under a floating window otherwise could. The window stays on the page.
 *
 * @param {PointerEvent} event - The press, on the header.
 * @param {HTMLElement} element - The window, positioned `fixed`.
 * @returns {boolean} Whether a drag started: not from a control, nor a button besides the main one.
 */
export function startHeaderDrag(event, element) {
  if (event.button !== 0 || !element || event.target.closest?.(CONTROLS)) return false
  const header = event.currentTarget
  event.preventDefault()
  header.setPointerCapture?.(event.pointerId)
  const { left, top } = element.getBoundingClientRect()
  const grabX = event.clientX - left
  const grabY = event.clientY - top

  const onMove = (move) => {
    const { width, height } = element.getBoundingClientRect()
    const maxLeft = Math.max(0, window.innerWidth - width)
    const maxTop = Math.max(0, window.innerHeight - height)
    element.style.left = `${Math.min(maxLeft, Math.max(0, move.clientX - grabX))}px`
    element.style.top = `${Math.min(maxTop, Math.max(0, move.clientY - grabY))}px`
  }
  const onEnd = () => {
    header.removeEventListener('pointermove', onMove)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) header.removeEventListener(type, onEnd)
    if (header.hasPointerCapture?.(event.pointerId)) header.releasePointerCapture(event.pointerId)
  }
  header.addEventListener('pointermove', onMove)
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) header.addEventListener(type, onEnd)
  return true
}
