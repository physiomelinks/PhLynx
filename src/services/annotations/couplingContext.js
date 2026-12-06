import { computed } from 'vue'

import { useLibraryStore } from '../../stores/libraryStore'
import { useBioPiecesStore } from '../../stores/bioPiecesStore'
import { buildCouplingContext, placesOf, quantityOfPort } from './couple'
import { locationSource } from './locationSources'

/**
 * The annotation context canCouple and the matcher read: the library's side-cars, and the places the location
 * source gives nodes (by default where they sit in the physiology view).
 *
 * @param {import('vue').Ref<Array<Object>>} [nodes] - The workspace's nodes, for `context`, `quantityOf` and
 *   `isPlaced`.
 * @returns {{
 *   getContext: (nodes?: Array<Object>) => Object,
 *   ensureContext: (nodes?: Array<Object>) => Promise<Object>,
 *   context: import('vue').ComputedRef<Object>,
 *   quantityOf: (port: Object, node: Object) => Object|null,
 *   isPlaced: (node: Object) => boolean,
 * }} getContext is synchronous and reactive: it reads only what is already parsed. ensureContext parses the given
 *   nodes' side-cars, and loads what the location source reads, first. `context` is getContext of `nodes`;
 *   quantityOf gives an annotated port's quantity in it, and isPlaced whether a node has a place there.
 */
export function useCouplingContext(nodes) {
  const libraryStore = useLibraryStore()
  const bioPiecesStore = useBioPiecesStore()

  /**
   * @param {Array<Object>} [nodes] - Workspace nodes: every node, so a node's places can name the cell it is on.
   * @param {Object} [options]
   * @param {(mathRef: string) => Object|null|undefined} [options.sidecarFor] - Side-cars to read first, e.g. as a
   *   save leaves them; undefined falls back to the library's.
   * @returns {Object} From buildCouplingContext.
   */
  function getContext(nodes, { sidecarFor } = {}) {
    const source = locationSource()
    return buildCouplingContext({
      sidecarFor: (mathRef) => sidecarFor?.(mathRef) ?? libraryStore.getParsedModuleAnnotations(mathRef),
      nodes,
      source,
      data: {
        pieces: bioPiecesStore.pieces ?? [],
        ...(source.read?.() ?? {}),
      },
    })
  }

  /**
   * @param {Array<Object>} [nodes] - The nodes whose side-cars to parse, also passed to getContext.
   * @returns {Promise<Object>} From buildCouplingContext.
   */
  async function ensureContext(nodes = []) {
    const mathRefs = [...new Set(nodes.map((node) => node.data?.mathRef).filter(Boolean))]
    await Promise.all([
      locationSource().ensure?.(),
      ...mathRefs.map((mathRef) => libraryStore.ensureModuleAnnotations(mathRef)),
    ])
    return getContext(nodes)
  }

  const context = computed(() => getContext(nodes?.value))
  const quantityOf = (port, node) => quantityOfPort(port, node, context.value)
  const isPlaced = (node) => placesOf(node, context.value).length > 0

  return { getContext, ensureContext, context, quantityOf, isPlaced }
}
