import { beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => {
  const state = { layouts: [], seeded: [], registered: 0 }
  const cytoscape = vi.fn(() => {
    const elements = new Map()
    return {
      add(list) {
        for (const { data } of list) {
          const position = { x: 0, y: 0 }
          elements.set(data.id, {
            data: (key) => data[key],
            position(next) {
              if (!next) return { ...position }
              state.seeded.push({ id: data.id, ...next })
              Object.assign(position, next)
            },
            moveTo(next) {
              Object.assign(position, next)
            },
          })
        }
      },
      getElementById: (id) => elements.get(id),
      layout(options) {
        state.layouts.push(options)
        return {
          run() {
            // Stand each node at a known centre so the write-back can be checked.
            let i = 0
            for (const element of elements.values()) element.moveTo({ x: 1000 + i++ * 1000, y: 500 })
          },
        }
      },
    }
  })
  // A plain counter: vitest clears mock calls between tests, and registration happens once, at load.
  cytoscape.use = () => state.registered++
  return { state, cytoscape }
})

vi.mock('cytoscape', () => ({ default: fake.cytoscape }))
vi.mock('cytoscape-fcose', () => ({ default: { name: 'fcose' } }))

import { relayoutNodes, runFcoseLayout } from '../../../../src/services/layouts/cytoscape.js'

const graph = () => ({
  nodes: [
    { id: 'a', dimensions: { width: 100, height: 40 }, position: { x: 10, y: 20 }, style: { color: 'red' } },
    { id: 'b', dimensions: {}, position: null },
  ],
  edges: [{ id: 'e', source: 'a', target: 'b' }],
})

describe('fCoSE layout', () => {
  beforeEach(() => {
    fake.state.layouts.length = 0
    fake.state.seeded.length = 0
  })

  it('starts from random positions and writes the centres back as top-left corners', async () => {
    const { nodes, edges } = graph()
    await runFcoseLayout(nodes, edges)

    expect(fake.state.layouts).toHaveLength(1)
    expect(fake.state.layouts[0]).toMatchObject({ name: 'fcose', randomize: true, quality: 'proof', numIter: 2500 })
    expect(fake.state.seeded).toEqual([])
    expect(nodes[0].position).toEqual({ x: 950, y: 480 })
    expect(nodes[1].position).toEqual({ x: 1900, y: 450 })
    expect(nodes[0].style).toEqual({ color: 'red', opacity: 1 })
    expect(nodes[1].style).toEqual({ opacity: 1 })
  })

  it('relays out from the current positions, seeding only nodes that have one', async () => {
    const { nodes, edges } = graph()
    await relayoutNodes(nodes, edges)

    expect(fake.state.layouts[0]).toMatchObject({ name: 'fcose', randomize: false })
    expect(fake.state.seeded).toEqual([{ id: 'a', x: 60, y: 40 }])
    expect(nodes[0].position).toEqual({ x: 950, y: 480 })
  })

  it('gives both the same physics settings', async () => {
    const first = graph()
    await runFcoseLayout(first.nodes, first.edges)
    const second = graph()
    await relayoutNodes(second.nodes, second.edges)

    const { randomize: _a, ...fresh } = fake.state.layouts[0]
    const { randomize: _b, ...current } = fake.state.layouts[1]
    expect(current).toEqual(fresh)
  })
  it('registers the fCoSE extension once, however many layouts run', async () => {
    const { nodes, edges } = graph()
    await runFcoseLayout(nodes, edges)
    await relayoutNodes(nodes, edges)

    expect(fake.state.registered).toBe(1)
  })
})
