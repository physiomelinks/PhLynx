/**
 * Dragging a species chip along its compartment's row in the physiological view, to reorder its compartment's species:
 * the others slide to where the drop would put them, and letting go keeps the order as one undo step.
 */

import { nextTick, onBeforeUnmount, ref } from 'vue'

import { chipOrder } from '../services/bioView/speciesLayout'

/** How far, in screen pixels, a species chip must be dragged before it moves: less is a click. */
const CHIP_DRAG_THRESHOLD = 4

/**
 * Dragging the species chips.
 *
 * @param {Object} options
 * @param {import('vue').Ref<Object|null>} options.species - The species laid out: { network, tokens } (see useBioNodes).
 * @param {import('vue').Ref<Object|null>} options.speciesDrift - How the species drawn are moved (see driftSpecies):
 *   set while a chip is dragged.
 * @param {(event: PointerEvent) => {x: number, y: number}|null} options.pointerAt - Where an event is in the flow.
 * @param {(nodeId: string, order: string[]) => Array<Object>} options.speciesOrderPreview - Where a compartment's
 *   chips go in an order (see useBioNodes).
 * @param {(id: string) => Object|undefined} options.findNode
 * @param {(id: string, patch: Object, type: string) => Promise} options.setChoice - Sets a node's bioView fields as
 *   one undo step.
 * @returns {{draggingChip: import('vue').Ref<string|null>, onChipPointerDown: Function, isDroppedClick: Function}}
 */
export function useSpeciesChips({ species, speciesDrift, pointerAt, speciesOrderPreview, findNode, setChoice }) {
  /** The key of the species chip being dragged along its row, if any. */
  const draggingChip = ref(null)
  /**
   * A chip drag under way: the token, where the pointer started (on screen and in the flow), where its centre is along
   * its row, whether it has moved, the order of its compartment's species it started in and the one it would leave
   * now, and where the other chips go in that. It moves the species drawn only, never the view's nodes.
   */
  let chipDrag = null
  /** Whether the click that ends a chip drag is to be ignored. */
  let isChipClickDropped = false

  /** Starts a possible drag of a species chip along its compartment's row. */
  function onChipPointerDown(event, token) {
    if (event.button !== 0 || !token.row) return
    const from = pointerAt(event)
    if (!from) return
    const order = chipOrder(species.value?.tokens ?? [], token.key)?.join('\n')
    chipDrag = {
      token,
      screen: { x: event.clientX, y: event.clientY },
      from,
      along: token[token.row.axis],
      moved: false,
      order,
      previewed: order,
      slots: null,
    }
    window.addEventListener('pointermove', onChipPointerMove)
    window.addEventListener('pointerup', onChipPointerUp)
    window.addEventListener('pointercancel', onChipPointerCancel)
    window.addEventListener('keydown', onChipKeyDown, true)
  }

  /**
   * Moves the dragged chip along its row, within its compartment, its paths with it, and slides the others into the
   * places they would take were it let go here. Their places are worked out again only when that order changes.
   */
  function onChipPointerMove(event) {
    if (!chipDrag) return
    const { token, screen, from } = chipDrag
    if (!chipDrag.moved && Math.hypot(event.clientX - screen.x, event.clientY - screen.y) < CHIP_DRAG_THRESHOLD) return
    const at = pointerAt(event)
    if (!at) return
    if (!chipDrag.moved) {
      chipDrag.moved = true
      draggingChip.value = token.key
    }
    const { axis, low, high } = token.row
    const half = (axis === 'x' ? token.width : token.height) / 2
    const start = token[axis]
    chipDrag.along = Math.min(Math.max(start + at[axis] - from[axis], low + half), Math.max(low + half, high - half))
    const order = chipOrder(species.value?.tokens ?? [], token.key, chipDrag.along)
    const key = order?.join('\n')
    if (key !== chipDrag.previewed) {
      chipDrag.previewed = key
      chipDrag.slots =
        key === chipDrag.order
          ? null
          : new Map(speciesOrderPreview(token.nodeId, order).map((slot) => [slot.key, { x: slot.x, y: slot.y }]))
    }
    const placed = new Map(chipDrag.slots ?? [])
    placed.set(token.key, { ...token, [axis]: chipDrag.along })
    speciesDrift.value = { placed }
  }

  /** Ends a chip drag, giving it back. */
  function endChipDrag() {
    window.removeEventListener('pointermove', onChipPointerMove)
    window.removeEventListener('pointerup', onChipPointerUp)
    window.removeEventListener('pointercancel', onChipPointerCancel)
    window.removeEventListener('keydown', onChipKeyDown, true)
    const drag = chipDrag
    chipDrag = null
    draggingChip.value = null
    return drag
  }

  /** Puts every chip back where it was, keeping the order. */
  function onChipPointerCancel() {
    const drag = endChipDrag()
    speciesDrift.value = null
    // A drag let go after Escape is no click on the chip.
    if (drag?.moved) {
      isChipClickDropped = true
      setTimeout(() => (isChipClickDropped = false))
    }
  }

  /** Escape during a chip drag cancels it. */
  function onChipKeyDown(event) {
    if (event.key !== 'Escape' || !chipDrag?.moved) return
    event.preventDefault()
    event.stopPropagation()
    onChipPointerCancel()
  }

  /** Keeps the order a chip was dragged into, for its compartment, as one undo step. */
  async function onChipPointerUp() {
    const drag = endChipDrag()
    if (!drag?.moved) return
    // The click this release makes is no click on the chip.
    isChipClickDropped = true
    setTimeout(() => (isChipClickDropped = false))
    const { token, along } = drag
    const tokens = species.value?.tokens ?? []
    const order = chipOrder(tokens, token.key, along)
    try {
      if (order && order.join('\n') !== drag.order) {
        const stored = findNode(token.nodeId)?.data?.bioView?.speciesOrder ?? []
        // Species not shown now, as under another scope, keep their place after these.
        const speciesOrder = [...order, ...stored.filter((curie) => !order.includes(curie))]
        await setChoice(token.nodeId, { speciesOrder }, 'bio-species-order')
      }
    } finally {
      // The chips keep where the drag showed them until the order kept has laid them out there.
      await nextTick()
      speciesDrift.value = null
    }
  }
  /** Whether a click on a chip is the one that ends its drag, which is no click on it: true once. */
  function isDroppedClick() {
    if (!isChipClickDropped) return false
    isChipClickDropped = false
    return true
  }

  onBeforeUnmount(() => endChipDrag())

  return { draggingChip, onChipPointerDown, isDroppedClick }
}
