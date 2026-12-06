import { ref, onUnmounted } from 'vue'

import { CONNECT_AUTOSCROLL_SPEED, CONNECT_AUTOSCROLL_ZONE } from '../utils/constants'
import { dispatchSyntheticMove, edgeAutoscrollStep } from '../utils/autoscroll'

/** The node ids of the connection editor's ghost rows, one per side, which add a port when a connection is dropped on them. */
export const GHOST_ID = Object.freeze({ source: 'ghost-src', target: 'ghost-tgt' })

export function useConnectionAutoscroll(canvasEl) {
  const draggingFrom = ref(null)
  let connectScrollRaf = null
  const mousePos = { x: 0, y: 0 }
  let startScrollTop = 0
  let jitterToggle = false 
  let activePointerId = 0

  function onConnectMouseMove(event) {
    // Only capture real user mouse movements, ignore our synthetic events
    if (!event.isTrusted) return
    mousePos.x = event.clientX
    mousePos.y = event.clientY

    if (event.pointerId !== undefined) {
      activePointerId = event.pointerId
    }
    
    const el = canvasEl.value
    if (!el) return

    const scrollDelta = el.scrollTop - startScrollTop

    // 2. If the container is scrolled, the real event coordinates are wrong for Vue Flow.
    if (scrollDelta !== 0) {
      // Stop the real event from reaching Vue Flow's document listeners
      event.stopPropagation() 

      const targetY = mousePos.y + scrollDelta

      // 3. Immediately dispatch a corrected event
      dispatchSyntheticMove(mousePos.x, targetY, activePointerId || 1)
    }
  }

  function startConnectAutoScroll() {
    if (connectScrollRaf) return
    window.addEventListener('mousemove', onConnectMouseMove, { capture: true })
    window.addEventListener('pointermove', onConnectMouseMove, { capture: true })

    function tick() {
      if (!draggingFrom.value) { stopConnectAutoScroll(); return }
      const el = canvasEl.value
      if (!el) { connectScrollRaf = null; return }

      const vy = mousePos.y - el.getBoundingClientRect().top
      if (edgeAutoscrollStep(el, vy, CONNECT_AUTOSCROLL_ZONE, CONNECT_AUTOSCROLL_SPEED)) {
        // Toggle jitter between +0.1 and -0.1 to force Vue Flow to recalculate 
        // the coordinate projection against the new scrollTop position.
        jitterToggle = !jitterToggle
        const jitter = jitterToggle ? 0.1 : -0.1
        const scrollDelta = el.scrollTop - startScrollTop
        dispatchSyntheticMove(mousePos.x + jitter, mousePos.y + jitter + scrollDelta, activePointerId)
      }

      connectScrollRaf = requestAnimationFrame(tick)
    }

    connectScrollRaf = requestAnimationFrame(tick)
  }

  function stopConnectAutoScroll() {
    if (connectScrollRaf) { 
      cancelAnimationFrame(connectScrollRaf)
      connectScrollRaf = null 
    }

    window.removeEventListener('mousemove', onConnectMouseMove, { capture: true })
    window.removeEventListener('pointermove', onConnectMouseMove, { capture: true })
  }

  function onConnectStart({ nodeId, handleId, handleType }) {
    const isGhost = nodeId === GHOST_ID.source || nodeId === GHOST_ID.target
    const uid  = isGhost ? nodeId : nodeId?.replace('src-', '').replace('tgt-', '')
    const side = nodeId === GHOST_ID.source ? 'source'
               : nodeId === GHOST_ID.target ? 'target'
               : handleType === 'source' ? 'source' : 'target'

    beginDrag(uid, side)
  }

  function onEdgeUpdateStart({ edge, type }) {
    // `type` tells us which end of the edge we grabbed ('source' or 'target').
    // We want to calculate the data for the *opposite* (fixed) end.
    const isDraggingTarget = type === 'target'
    const fixedNodeId = isDraggingTarget ? edge.source : edge.target
    const fixedSide = isDraggingTarget ? 'source' : 'target'
    
    // Extract the UID exactly like you do in onConnectStart
    const uid = fixedNodeId?.replace('src-', '')?.replace('tgt-', '')
               
    beginDrag(uid, fixedSide)
  }

  /** Starts scrolling with a drag from a port, measuring scroll from where the container is now. */
  function beginDrag(uid, side) {
    draggingFrom.value = { uid, side }
    startScrollTop = canvasEl.value?.scrollTop ?? 0
    startConnectAutoScroll()
  }

  function endDrag() {
    draggingFrom.value = null
    stopConnectAutoScroll()
  }

  onUnmounted(() => {
    stopConnectAutoScroll()
  })

  return {
    draggingFrom,
    onConnectStart,
    onConnectEnd: endDrag,
    onEdgeUpdateStart,
    onEdgeUpdateEnd: endDrag,
  }
}
