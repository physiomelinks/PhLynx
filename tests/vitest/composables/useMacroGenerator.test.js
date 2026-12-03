import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const flow = vi.hoisted(() => ({}))
vi.mock('@vue-flow/core', async (importOriginal) => ({
  ...(await importOriginal()),
  useVueFlow: () => flow,
}))

import { useMacroGenerator } from '../../../src/composables/useMacroGenerator.js'
import { useWorkspaceAppearanceStore } from '../../../src/stores/workspaceAppearanceStore.js'
import { GHOST_NODE_TYPE } from '../../../src/utils/constants.js'

const nodes = ref([])
const edges = ref([])
Object.assign(flow, {
  nodes,
  edges,
  getNodes: nodes,
  addNodes: (added) => nodes.value.push(...added),
  addEdges: (added) => edges.value.push(...added),
})

const macroNode = (id, x) => ({ id, type: 'moduleNode', position: { x, y: 0 }, data: { name: id } })

describe('useMacroGenerator', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    nodes.value = []
    edges.value = []
  })

  it('gives the internal and chaining edges the default appearance for new connections', () => {
    useWorkspaceAppearanceStore().setConnectionDefaults({ path: 'step', arrow: 'small' })
    const ghost = { id: 'ghost', type: GHOST_NODE_TYPE, position: { x: 300, y: 0 }, data: { targetNodeId: 'a' } }
    const macro = {
      flow: {
        nodes: [macroNode('a', 0), macroNode('b', 100), ghost],
        edges: [
          { id: 'ab', source: 'a', target: 'b', type: 'smoothstep' },
          { id: 'b-ghost', source: 'b', target: 'ghost', sourceHandle: 's', targetHandle: 't' },
        ],
      },
      repeatCount: 2,
    }

    useMacroGenerator().processMacroGeneration(macro)

    // Two internal edges, and one chaining edge from the first copy into the second.
    expect(edges.value).toHaveLength(3)
    for (const edge of edges.value) expect(edge.data.appearance).toEqual({ path: 'step', arrow: 'small' })
  })

  it('leaves the appearance out while the default is the built-in one', () => {
    const macro = { flow: { nodes: [macroNode('a', 0), macroNode('b', 100)], edges: [{ id: 'ab', source: 'a', target: 'b' }] }, repeatCount: 1 }

    useMacroGenerator().processMacroGeneration(macro)

    expect(edges.value).toHaveLength(1)
    expect(edges.value[0].data).toEqual({})
  })

  it("gives each copy its own variables, ports and handles, so changing one copy's leaves the others' alone", () => {
    const data = {
      name: 'a',
      variables: [{ name: 'v', value: '1' }],
      ports: [{ label: 'p', variables: ['v'] }],
      handles: [{ id: 'h', slot: 0 }],
    }
    const macro = { flow: { nodes: [{ id: 'a', type: 'moduleNode', position: { x: 0, y: 0 }, data }], edges: [] }, repeatCount: 2 }

    useMacroGenerator().processMacroGeneration(macro)
    const [first, second] = nodes.value
    first.data.variables[0].value = '2'
    first.data.ports[0].variables.push('w')
    first.data.handles[0].slot = 3

    expect(second.data.variables).toEqual([{ name: 'v', value: '1' }])
    expect(second.data.ports).toEqual([{ label: 'p', variables: ['v'] }])
    expect(second.data.handles).toEqual([{ id: 'h', slot: 0 }])
    expect(data.variables[0].value).toBe('1')
  })

  it('gives a chaining edge the type, style, markers and data of the edge into the ghost, as internal edges get theirs', () => {
    const ghost = { id: 'ghost', type: GHOST_NODE_TYPE, position: { x: 300, y: 0 }, data: { targetNodeId: 'a' } }
    const look = { type: 'smoothstep', style: { strokeWidth: 2 }, markerEnd: { type: 'arrow' }, data: { note: 'kept' } }
    const macro = {
      flow: {
        nodes: [macroNode('a', 0), macroNode('b', 100), ghost],
        edges: [
          { id: 'ab', source: 'a', target: 'b', ...look },
          { id: 'b-ghost', source: 'b', target: 'ghost', sourceHandle: 's', targetHandle: 't', ...look },
        ],
      },
      repeatCount: 2,
    }

    useMacroGenerator().processMacroGeneration(macro)

    const chain = edges.value.find((edge) => edge.id.startsWith('chain_'))
    const internal = edges.value.find((edge) => edge.id.startsWith('edge_'))
    for (const edge of [chain, internal]) {
      expect(edge).toMatchObject({ type: 'smoothstep', style: { strokeWidth: 2 }, markerEnd: { type: 'arrow' }, data: { note: 'kept' } })
    }
    expect(chain).toMatchObject({ sourceHandle: 's', targetHandle: 't', selected: false })
    expect(chain).not.toHaveProperty('targetGhostId')
    expect(chain.data).not.toBe(internal.data)
  })
})
