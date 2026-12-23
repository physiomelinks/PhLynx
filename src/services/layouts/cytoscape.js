import fcose from 'cytoscape-fcose'

import { separateRects } from './separate'

// Cytoscape loads in the background; the fCoSE extension is registered with it once, when it arrives.
const cytoscapePromise = import('cytoscape').then(({ default: cytoscape }) => {
  cytoscape.use(fcose)
  return cytoscape
})

/**
 * Physics settings for every fCoSE run. Only `randomize` differs between a fresh layout and a relayout.
 */
const FCOSE_OPTIONS = {
  name: 'fcose',

  // Quality vs Performance ('proof' is highest quality, slower).
  quality: 'proof',

  // Whether or not to animate the layout.
  animate: false,

  // PHYSICS SETTINGS
  // Separation force between nodes.
  nodeRepulsion: 45000000,
  // Ideal length of edges (the "rest length" of the springs).
  idealEdgeLength: 200,
  // Strength of edge springs.
  edgeElasticity: 0.45,
  // Nesting (compound) gravity.
  nestingFactor: 0.1,
  // Gravity force (constant force that pulls them to center).
  gravity: 0.025,
  // Maximum number of iterations to perform.
  numIter: 2500,
}

/**
 * Lays nodes out with fCoSE, moves any that overlap apart, and writes the new top-left positions back onto them.
 *
 * @param {Array} nodes - Array of node objects to reposition
 * @param {Array} edges - Array of edge objects
 * @param {object} [options]
 * @param {boolean} [options.fromCurrent=false] - Start from the nodes' current positions (for smoother
 *   transitions) instead of random ones.
 */
export async function runFcoseLayout(nodes, edges, { fromCurrent = false } = {}) {
  const cytoscape = await cytoscapePromise
  const cy = cytoscape({
    headless: true,
    elements: [],
    style: [
      {
        selector: 'node',
        style: {
          width: 'data(width)',
          height: 'data(height)',
        },
      },
    ],
  })

  const cyNodes = nodes.map((node) => ({
    data: {
      id: node.id,
      width: node.dimensions.width || 200,
      height: node.dimensions.height || 100,
    },
  }))

  const cyEdges = edges.map((edge) => ({
    data: {
      id: edge.id,
      source: edge.source,
      target: edge.target,
    },
  }))

  cy.add([...cyNodes, ...cyEdges])

  if (fromCurrent) {
    nodes.forEach((node) => {
      if (node.position) {
        const cyNode = cy.getElementById(node.id)
        const w = cyNode.data('width')
        const h = cyNode.data('height')
        // Convert from top-left to center coordinates
        cyNode.position({
          x: node.position.x + w / 2,
          y: node.position.y + h / 2,
        })
      }
    })
  }

  cy.layout({ ...FCOSE_OPTIONS, randomize: !fromCurrent }).run()

  // Center -> Top-Left conversion.
  const rects = nodes.map((node) => {
    const cyNode = cy.getElementById(node.id)
    const { x, y } = cyNode.position()
    const width = cyNode.data('width')
    const height = cyNode.data('height')
    return { x: x - width / 2, y: y - height / 2, width, height }
  })
  // fCoSE balances forces, which doesn't keep wide nodes off each other.
  separateRects(rects)

  nodes.forEach((node, i) => {
    node.position = { x: rects[i].x, y: rects[i].y }
    node.style = { ...node.style, opacity: 1 }
  })
}

/**
 * Relayouts nodes while preserving existing port configurations, starting from where they are now.
 *
 * @param {Array} nodes - Array of node objects to reposition
 * @param {Array} edges - Array of edge objects
 */
export function relayoutNodes(nodes, edges) {
  return runFcoseLayout(nodes, edges, { fromCurrent: true })
}
