/**
 * A list of what vue-flow's add and remove calls take as one item or several.
 *
 * @template T
 * @param {T | T[]} items
 * @returns {T[]}
 */
export const asList = (items) => (Array.isArray(items) ? items : [items])

/**
 * The part of a `useVueFlow()` store that composables read and write, over plain `nodes` and `edges` refs, so a test
 * sees each change in the refs it holds. Data updates write a new data object on the same node, as vue-flow does.
 *
 * Use it inside a `vi.mock('@vue-flow/core', …)` factory through `await import()`, since the factory is hoisted above
 * ordinary imports, and spread it to add or override what a test needs:
 *
 * ```js
 * vi.mock('@vue-flow/core', async (importOriginal) => {
 *   const { createFakeFlow } = await import('../helpers/fakeVueFlow.js')
 *   return { ...(await importOriginal()), useVueFlow: () => createFakeFlow({ nodes, edges }) }
 * })
 * ```
 *
 * @param {{ nodes: { value: object[] }, edges: { value: object[] } }} flow
 */
export function createFakeFlow({ nodes, edges }) {
  const findNode = (id) => nodes.value.find((node) => node.id === id)
  return {
    nodes,
    edges,
    findNode,
    findEdge: (id) => edges.value.find((edge) => edge.id === id),
    updateNodeData: (id, update, { replace = false } = {}) => {
      const node = findNode(id)
      if (!node) return
      const patch = typeof update === 'function' ? update(node) : update
      node.data = replace ? patch : { ...node.data, ...patch }
    },
    addNodes: (added) => nodes.value.push(...asList(added)),
    removeNodes: (ids) => (nodes.value = nodes.value.filter((node) => !asList(ids).includes(node.id))),
    addEdges: (added) => edges.value.push(...asList(added)),
    removeEdges: (ids) => (edges.value = edges.value.filter((edge) => !asList(ids).includes(edge.id))),
  }
}
