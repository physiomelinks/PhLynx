import { describe, expect, it } from 'vitest'
import { buildGhostHandles, getHandleId, getHandleStyle, normaliseHandleSlots, reorganiseHandles } from '../../../src/utils/handles'

describe('handle layout', () => {
  it('keeps explicit side slots stable even when the handle array order changes', () => {
    const leftHandles = [
      { uid: 'left-1', side: 'left', variant: 'default', slotIndex: 0 },
      { uid: 'left-2', side: 'left', variant: 'default', slotIndex: 1 },
      { uid: 'ghost-1', side: 'left', variant: 'ghost', slotIndex: 2 },
      { uid: 'ghost-2', side: 'left', variant: 'ghost', slotIndex: 3 },
    ]

    const reordered = [leftHandles[2], leftHandles[0], leftHandles[3], leftHandles[1]]

    expect(getHandleStyle(leftHandles[0], leftHandles)).toEqual(getHandleStyle(leftHandles[0], reordered))
    expect(getHandleStyle(leftHandles[1], leftHandles)).toEqual(getHandleStyle(leftHandles[1], reordered))
  })

  it('assigns stable slot indices to ghost handles and active handles on each side', () => {
    const handles = [...buildGhostHandles(2, 2)]
    const normalised = normaliseHandleSlots(handles)

    expect(normalised.every((handle) => Number.isInteger(handle.slotIndex))).toBe(true)
    expect(normalised.filter((handle) => handle.side === 'left').map((handle) => handle.slotIndex)).toEqual([0, 1])
  })

  it('centres a single real handle within the ghost pool on that side', () => {
    const handles = [
      { uid: 'real-1', side: 'top', variant: 'default', slotIndex: 0 },
      ...buildGhostHandles(7, 5)
        .filter((handle) => handle.side === 'top')
        .map((handle, index) => ({ ...handle, slotIndex: index })),
    ]

    const normalised = normaliseHandleSlots(handles)
    const topHandles = normalised.filter((handle) => handle.side === 'top')
    const real = topHandles.find((handle) => handle.variant === 'default')
    const realIndex = topHandles.findIndex((handle) => handle.uid === real.uid)

    expect(realIndex).toBe(3)
  })

  it('keeps the ghost pool size at the configured total minus real handles on each side', () => {
    const realHandles = [
      { uid: 'real-left-1', side: 'left', variant: 'default' },
      { uid: 'real-left-2', side: 'left', variant: 'default' },
      { uid: 'real-top-1', side: 'top', variant: 'default' },
    ]

    const ghosts = buildGhostHandles(7, 5, realHandles)

    expect(ghosts.filter((handle) => handle.side === 'left')).toHaveLength(3)
    expect(ghosts.filter((handle) => handle.side === 'top')).toHaveLength(6)
    expect(ghosts.filter((handle) => handle.side === 'right')).toHaveLength(5)
    expect(ghosts.filter((handle) => handle.side === 'bottom')).toHaveLength(7)
  })
})

describe('reorganiseHandles', () => {
  const handle = (uid, side, variant, slotIndex) => ({ uid, side, variant, slotIndex, port: { label: uid } })
  const box = (id, x, y, handles) => ({ id, position: { x, y }, dimensions: { width: 100, height: 60 }, data: { name: id, handles } })

  it('moves a handle to the side facing its neighbour, swapping with the central ghost there', () => {
    const a = box('a', 0, 0, [handle('p', 'left', 'default', 1), ...['g0', 'g1', 'g2'].map((uid, i) => handle(uid, 'right', 'ghost', i)), handle('g3', 'left', 'ghost', 0)])
    const b = box('b', 400, 0, [])
    const p = a.data.handles[0]
    reorganiseHandles([a, b], [{ source: 'a', target: 'b', sourceHandle: getHandleId(p), targetHandle: 'x' }])

    const sides = Object.fromEntries(a.data.handles.map((h) => [h.uid, [h.side, h.slotIndex]]))
    expect(sides).toEqual({ g1: ['left', 0], g3: ['left', 1], g0: ['right', 0], p: ['right', 1], g2: ['right', 2] })
  })

  it('orders a side’s active handles as their neighbours lie, centred among its ghosts', () => {
    const p = handle('p', 'right', 'default', 0)
    const q = handle('q', 'right', 'default', 1)
    const a = box('a', 0, 200, [p, q, ...['g0', 'g1', 'g2'].map((uid, i) => handle(uid, 'right', 'ghost', i + 2))])
    const high = box('high', 400, 100, [])
    const low = box('low', 400, 300, [])
    const edges = [
      { source: 'a', target: 'low', sourceHandle: getHandleId(p), targetHandle: 'x' },
      { source: 'a', target: 'high', sourceHandle: getHandleId(q), targetHandle: 'x' },
    ]
    reorganiseHandles([a, high, low], edges)

    expect(a.data.handles.map((h) => h.uid)).toEqual(['g0', 'q', 'p', 'g1', 'g2'])
    expect(a.data.handles.map((h) => h.slotIndex)).toEqual([0, 1, 2, 3, 4])
  })

  it('keeps and moves a handle with no variant, as an active one', () => {
    const a = box('a', 0, 0, [handle('p', 'left', undefined, 1), ...['g0', 'g1', 'g2'].map((uid, i) => handle(uid, 'right', 'ghost', i)), handle('g3', 'left', 'ghost', 0)])
    const b = box('b', 400, 0, [])
    const p = a.data.handles[0]
    reorganiseHandles([a, b], [{ source: 'a', target: 'b', sourceHandle: getHandleId(p), targetHandle: 'x' }])

    const sides = Object.fromEntries(a.data.handles.map((h) => [h.uid, [h.side, h.slotIndex]]))
    expect(sides).toEqual({ g1: ['left', 0], g3: ['left', 1], g0: ['right', 0], p: ['right', 1], g2: ['right', 2] })
  })
})
