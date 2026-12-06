/**
 * Scrolls a container one frame's worth while a drag is near its top or bottom edge, faster the nearer it is.
 *
 * @param {HTMLElement} el - The scrolling container.
 * @param {number} viewportY - The pointer's height within the container's visible area.
 * @param {number} zone - How near the edge, in px, scrolling starts.
 * @param {number} speed - The most it scrolls in a frame, in px, reached at the edge.
 * @returns {boolean} Whether it scrolled.
 */
export function edgeAutoscrollStep(el, viewportY, zone, speed) {
  const height = el.clientHeight
  const maxScroll = el.scrollHeight - height
  if (viewportY < zone && el.scrollTop > 0) {
    el.scrollTop = Math.max(0, el.scrollTop - speed * (1 - Math.max(0, viewportY) / zone))
    return true
  }
  if (viewportY > height - zone && el.scrollTop < maxScroll) {
    el.scrollTop = Math.min(maxScroll, el.scrollTop + speed * (1 - (height - viewportY) / zone))
    return true
  }
  return false
}

/**
 * Sends the document a pointer move and a mouse move of the primary button, at the given point, as a drag in progress
 * would.
 *
 * @param {number} x - Client x.
 * @param {number} y - Client y.
 * @param {number} pointerId
 */
export function dispatchSyntheticMove(x, y, pointerId) {
  const options = {
    clientX: x,
    clientY: y,
    screenX: x,
    screenY: y,
    pointerId,
    pointerType: 'mouse',
    buttons: 1,
    bubbles: true,
    cancelable: true,
    view: window,
  }
  document.dispatchEvent(new PointerEvent('pointermove', options))
  document.dispatchEvent(new MouseEvent('mousemove', options))
}
