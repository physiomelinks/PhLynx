import { useVueFlow } from '@vue-flow/core'
import { computed, onBeforeUnmount, ref } from 'vue'
import { setEdgeRoute } from '../services/routing/edgeRoutes'
import { useFlowHistoryStore } from '../stores/historyStore'
import { useEdgeDragOffsets } from './useEdgeDragOffsets'
import {
  editableRoute,
  moveSegment,
  routeWaypoints,
  segmentAxis,
  snapCoordinate,
} from '../utils/edgeRoute'
import { FLOW_IDS } from '../utils/constants'

/** Screen pixels within which a dragged segment lines up with a handle or another bend. */
const SNAP_PIXELS = 6

/** Shortest segment, in flow units, that gets a drag handle. */
const MIN_HANDLE_SEGMENT = 12

/**
 * Lets the user reshape a selected coupling edge by dragging its segments, draw.io style.
 *
 * @param {Object} props - The edge component's props.
 * @param {string} [flowId=FLOW_IDS.MAIN]
 * @returns {{ route: ComputedRef, handles: ComputedRef, isEditing: ComputedRef, startDrag: Function }}
 *   route is the polyline to draw while dragging (else null); handles are the segment midpoints.
 */
export function useEdgeRouteEditing(props, flowId = FLOW_IDS.MAIN) {
  const { findEdge, getSelectedEdges, screenToFlowCoordinate, viewport } = useVueFlow(flowId)
  const history = useFlowHistoryStore()
  const { edgeDragOffsets } = useEdgeDragOffsets()

  const draft = ref(null)
  let drag = null

  const isEditing = computed(() => props.selected && getSelectedEdges.value.length === 1)

  // The segments between the two stubs, each with its midpoint and the way it moves.
  const handles = computed(() => {
    // While its nodes are dragged together the line moves away from its stored route.
    if (!isEditing.value || edgeDragOffsets.value.has(props.id)) return []
    const route = draft.value ?? editableRoute(props)
    const result = []
    for (let i = 1; i <= route.length - 3; i++) {
      const a = route[i]
      const b = route[i + 1]
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < MIN_HANDLE_SEGMENT) continue
      result.push({ index: i, axis: segmentAxis(route, i), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
    }
    return result
  })

  const toFlow = (event) => screenToFlowCoordinate({ x: event.clientX, y: event.clientY })

  function onMove(event) {
    if (!drag) return
    const point = toFlow(event)
    const { route, index, axis, start, origin } = drag
    const raw = origin + point[axis] - start[axis]
    // Line up with either handle or another bend; Alt places freely.
    const targets = route.filter((_, j) => j !== index && j !== index + 1).map((p) => p[axis])
    const value = event.altKey ? raw : snapCoordinate(raw, targets, SNAP_PIXELS / viewport.value.zoom)
    draft.value = moveSegment(route, index, value)
  }

  function finish(commit) {
    if (!drag) return
    const { element, pointerId } = drag
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('keydown', onKeyDown, true)
    if (element.isConnected && element.hasPointerCapture?.(pointerId)) element.releasePointerCapture(pointerId)
    if (commit && draft.value) setEdgeRoute({ findEdge, history }, props.id, routeWaypoints(draft.value))
    drag = null
    draft.value = null
  }

  const onUp = () => finish(true)
  const onCancel = () => finish(false)

  function onKeyDown(event) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    finish(false)
  }

  /**
   * Starts dragging a segment handle.
   *
   * @param {PointerEvent} event
   * @param {{index: number, axis: 'x'|'y'}} handle
   */
  function startDrag(event, handle) {
    if (event.button !== 0 || drag) return
    event.stopPropagation()
    event.preventDefault()
    const route = editableRoute(props)
    const element = event.currentTarget
    element.setPointerCapture?.(event.pointerId)
    drag = {
      route,
      index: handle.index,
      axis: handle.axis,
      start: toFlow(event),
      origin: route[handle.index][handle.axis],
      element,
      pointerId: event.pointerId,
    }
    // On window, as the handle may be re-keyed, and so unmounted, as the route changes shape.
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKeyDown, true)
  }

  onBeforeUnmount(() => finish(false))

  return { route: computed(() => draft.value), handles, isEditing, startDrag }
}
