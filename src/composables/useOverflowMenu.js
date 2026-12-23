/**
 * Fitting a row of controls to its width: when they don't all fit, some are hidden, in a set order, for a menu to offer
 * instead. It measures rather than uses breakpoints, as which controls a row shows, and how wide they are, varies.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * Hides as few of a row's controls as fit it, and hides more or fewer as its width or contents change.
 *
 * @param {import('vue').Ref<HTMLElement|null>} rowRef The row, which overflows (rather than wraps or clips) when its
 *   controls don't fit. It can appear, or be replaced, after mounting.
 * @param {import('vue').Ref<Array<string>>} ids The ids of the controls that can be hidden, the first to go first.
 * @param {Object} [options]
 * @param {Function} [options.contents] Gives what, besides its width, changes how wide the row's controls are, such
 *   as a button's label, so the row is fitted again when it changes.
 * @param {() => Object<string, Object>} [options.items] Gives the menu item for each control by id, in the row's
 *   order, for `moreItems`.
 * @returns {{
 *   hidden: import('vue').ComputedRef<Set<string>>,
 *   fit: Function,
 *   moreItems: import('vue').ComputedRef<Array<Object>>,
 *   moreMenu: import('vue').Ref<Object|null>,
 * }} `moreItems` are the items of the controls hidden, in the row's order; bind the menu offering them to
 *   `moreMenu`, which closes once nothing is hidden, as its button goes then.
 */
export function useOverflowMenu(rowRef, ids, { contents = () => null, items = () => ({}) } = {}) {
  const hiddenCount = ref(0)
  const hidden = computed(() => new Set(ids.value.slice(0, hiddenCount.value)))

  const moreMenu = ref(null)
  const moreItems = computed(() => {
    const byId = items()
    return Object.keys(byId)
      .filter((id) => hidden.value.has(id))
      .map((id) => byId[id])
  })
  watch(
    () => hidden.value.size,
    (size) => {
      if (!size) moreMenu.value?.hide()
    }
  )

  // A later fit supersedes one still going, as the row has changed under it.
  let fitCount = 0

  /**
   * Shows every control, then hides them one by one until the row fits. Each step waits only for Vue to update the
   * DOM, not for the browser to paint, so the row is never seen part way.
   */
  async function fit() {
    const row = rowRef.value
    if (!row) return
    const thisFit = ++fitCount
    hiddenCount.value = 0
    await nextTick()
    while (thisFit === fitCount && hiddenCount.value < ids.value.length && row.scrollWidth > row.clientWidth) {
      hiddenCount.value++
      await nextTick()
    }
  }

  // Fitted again when what it can hide, or how wide its controls are, changes. Not on hiding, which fitting does.
  watch(() => [ids.value.join('\n'), contents()], fit, { flush: 'post', deep: true })

  // Watched from when the row appears, which can be after mounting, as a dialog renders its header only once shown.
  let resizeObserver = null
  /**
   * Fits the row, and fits it again as its width changes, from when it appears until it goes.
   *
   * @param {HTMLElement|null} row
   */
  function observe(row) {
    resizeObserver?.disconnect()
    resizeObserver = null
    if (!row) return
    fit()
    // Its width only: hiding a control changes what is in the row, not how wide it is.
    if (typeof ResizeObserver === 'undefined') return
    let lastWidth = null
    resizeObserver = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === lastWidth) return
      lastWidth = entry.contentRect.width
      fit()
    })
    resizeObserver.observe(row)
  }
  onMounted(() => {
    observe(rowRef.value)
    watch(rowRef, observe, { flush: 'post' })
  })
  onBeforeUnmount(() => resizeObserver?.disconnect())

  return { hidden, fit, moreItems, moreMenu }
}
