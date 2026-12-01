import { describe, expect, it } from 'vitest'

import { invertRescaleLayout, runRescaleLayout } from '../../../../src/services/layouts/rescale.js'
import { attachNewNodeToFrame } from '../../../../src/utils/nodes.js'

const nodesAt = (...points) => points.map(([x, y], i) => ({ id: `n${i}`, position: { x, y }, data: { name: `n${i}` } }))

describe('runRescaleLayout', () => {
  it('centres the prescribed positions on the origin in both directions', async () => {
    const nodes = nodesAt([100, 200], [300, 600])
    expect(await runRescaleLayout(nodes, 2, 100)).toBe(true)
    expect(nodes.map((node) => node.position)).toEqual([
      { x: -100, y: -50 },
      { x: 100, y: 50 },
    ])
    expect(nodes[0].data.layoutFrame).toMatchObject({ xCentre: 200, yCentre: 400, xScale: 1, yScale: 0.25 })
    expect(nodes[1].data.layoutRef).toEqual({ refX: 300, refY: 600 })
  })

  it('keeps a lone node at the origin', async () => {
    const nodes = nodesAt([40, 70])
    await runRescaleLayout(nodes)
    expect(nodes[0].position).toEqual({ x: 0, y: 0 })
  })

  it('places a new node in the frame its neighbours were laid out in', async () => {
    const nodes = nodesAt([100, 200], [300, 600])
    await runRescaleLayout(nodes, 2, 100)
    expect(attachNewNodeToFrame({ x: 100, y: 50 }, nodes[0].data).layoutRef).toEqual({ refX: 300, refY: 600 })
  })
})

describe('invertRescaleLayout', () => {
  it('puts each node back where it was prescribed', async () => {
    const nodes = nodesAt([100, 200], [300, 600])
    await runRescaleLayout(nodes, 2, 100)
    invertRescaleLayout(nodes)
    expect(nodes.map((node) => node.position)).toEqual([
      { x: 100, y: 200 },
      { x: 300, y: 600 },
    ])
  })
})
