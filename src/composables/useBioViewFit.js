/**
 * How the physiological view is fitted: once there is first something to show (or put back as it was left, over the
 * same instances), then again as the layout settles, until the user chooses the view by panning, zooming or dragging.
 */

import { computed, nextTick, onBeforeUnmount, watch } from 'vue'

/**
 * Fitting the view.
 *
 * @param {Object} options
 * @param {import('vue').Ref<Array<Object>>} options.nodes - The diagram's nodes, which say which instances a view is of.
 * @param {import('vue').Ref<Array<Object>>} options.bioNodes - The view's nodes, as drawn.
 * @param {import('vue').Ref<Array<Object>>} options.laidOutNodes - The view's nodes as laid out, before a selection or
 *   a run's frame adds to them.
 * @param {Object} options.flow - The view's vue-flow: its `viewport`, `fitView`, `setViewport` and `onMoveStart`.
 * @param {Object} options.viewMode - The view-mode store, which remembers the view as it was left (`bioViewport`).
 * @param {Object} options.history - The history store, whose `isReplaying` an undo or redo sets.
 * @param {() => Object} options.fitViewParams - How the view is fitted (see fitView).
 * @returns {{onNodesInitialized: Function, onPaneReady: Function, chooseView: Function, keepView: Function}}
 *   chooseView: the user chose the view, so it is not fitted again; keepView: it is neither set nor fitted again.
 */
export function useBioViewFit({ nodes, bioNodes, laidOutNodes, flow, viewMode, history, fitViewParams }) {
  const { viewport, fitView, setViewport, onMoveStart } = flow
  /** Which instances a view was of: a remembered view is only put back over the same ones. */
  const viewKey = () =>
    nodes.value
      .map((node) => `${node.id}=${node.data?.name ?? ''}`)
      .sort()
      .join(' ')
  // An empty view is not remembered, so the next one with something in it is fitted.
  onBeforeUnmount(() => {
    viewMode.bioViewport = bioNodes.value.length ? { ...viewport.value, key: viewKey() } : null
  })

  // vue-flow says nodes are initialised again whenever new ones are measured, as when a template is placed, so
  // the view is set once, or it would jump away from what was just added. It is set when there is first something
  // to show: an empty view, as before a workspace is opened, leaves it to be fitted when one is.
  let isViewSet = false
  // Until the user pans, zooms or drags, the view keeps fitting the layout as it settles: roles and places can arrive
  // after the first nodes are measured, as when sidecars load or annotations are applied. An undo or redo never
  // moves it, so the user sees what changed where they were looking.
  let isViewChosen = false
  onMoveStart(({ event }) => {
    if (event) isViewChosen = true
  })
  function setView() {
    if (isViewSet || !bioNodes.value.length) return
    isViewSet = true
    const saved = viewMode.bioViewport
    if (saved?.key === viewKey()) {
      setViewport(saved)
      isViewChosen = true
    } else fitLayout()
  }
  /** Fits the layout, at once, clear of what lies over the view. */
  const fitLayout = () => fitView({ ...fitViewParams(), duration: 0 })
  /**
   * Where the laid-out pieces reach, so a refit follows only a change in extent, not a selection. The nodes are read
   * where bioNodes draws them, before a selection or a run's frame adds to them, so neither works it out again.
   */
  const extent = computed(() =>
    laidOutNodes.value
      .filter((node) => !node.parentNode)
      .map(
        (node) =>
          `${Math.round(node.position.x)},${Math.round(node.position.y)},${node.width ?? ''},${node.height ?? ''}`,
      )
      .join(';'),
  )
  watch(extent, async () => {
    if (!isViewSet || isViewChosen || history.isReplaying) return
    await nextTick()
    fitLayout()
  })
  const onNodesInitialized = () => setView()
  const onPaneReady = () => setView()
  // The workspace behind the view was replaced or cleared: fit what comes next.
  watch(
    () => bioNodes.value.length === 0,
    (isEmpty) => {
      if (isEmpty) isViewSet = isViewChosen = false
    },
    { flush: 'sync' },
  )

  /** The user chose the view: it stays where they are working, however the layout's extent changes. */
  const chooseView = () => {
    isViewChosen = true
  }
  /** The view stays where it is, as when something is placed where the user put it: neither set nor fitted again. */
  const keepView = () => {
    isViewSet = isViewChosen = true
  }

  return { onNodesInitialized, onPaneReady, chooseView, keepView }
}
