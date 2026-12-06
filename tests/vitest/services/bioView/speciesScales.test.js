import { describe, expect, it } from 'vitest'

describe('the flow drawn widest for each species', () => {
  it('is nearly the largest of the species’ own flows over the stretch, whatever a few points above it are', async () => {
    const { flowScales } = await import('../../../../src/services/bioView/speciesScales.js')
    // A spike at the first point, as a solver's first step gives, over a flow that rises to 2.
    const calcium = Float64Array.from({ length: 1000 }, (_, i) => (i === 0 ? 1e9 : (-2 * i) / 999))
    const sodium = Float64Array.from({ length: 1000 }, () => 500)
    const lcc = { key: 'lcc', species: 'Ca', values: calcium }
    const ncx = { key: 'ncx', species: 'Ca', values: calcium.map((value, i) => (i === 0 ? 0 : value / 4)) }
    const channel = { key: 'na', species: 'Na', values: sodium }
    const flows = [lcc, ncx, channel]
    const bySpecies = flowScales(flows, [0, 999])
    expect(bySpecies(lcc)).toBeGreaterThan(1.9)
    expect(bySpecies(lcc)).toBeLessThanOrEqual(2)
    expect(bySpecies(ncx)).toBe(bySpecies(lcc))
    expect(bySpecies(channel)).toBe(500)
    // Over a stretch where it flows at one point alone, that point's size.
    const one = { key: 'one', species: 'Ca', values: Float64Array.from([0, 0, 3, 0]) }
    expect(flowScales([one], [0, 3])(one)).toBe(3)
    expect(flowScales([{ ...one, values: Float64Array.from([0, 0]) }], [0, 1])(one)).toBe(0)
  })

  it('compares each path with itself or with every flow instead, and scales to spikes when asked', async () => {
    const { flowScales } = await import('../../../../src/services/bioView/speciesScales.js')
    const big = {
      key: 'big',
      species: 'Ca',
      values: Float64Array.from({ length: 200 }, (_, i) => (i === 0 ? 1000 : 8)),
    }
    const small = { key: 'small', species: 'Ca', values: Float64Array.from({ length: 200 }, () => 2) }
    const other = { key: 'other', species: 'Na', values: Float64Array.from({ length: 200 }, () => 50) }
    const flows = [big, small, other]
    const byPath = flowScales(flows, [0, 199], { group: 'path' })
    expect([byPath(big), byPath(small), byPath(other)]).toEqual([8, 2, 50])
    const overall = flowScales(flows, [0, 199], { group: 'all' })
    expect([overall(big), overall(small), overall(other)]).toEqual([50, 50, 50])
    const spiked = flowScales(flows, [0, 199], { group: 'species', spikes: true })
    expect([spiked(big), spiked(small), spiked(other)]).toEqual([1000, 1000, 50])
  })
})

describe('the tint a focused species gives its compartments', () => {
  const outside = { nodeId: 'out', unit: 'mM', values: Float64Array.from([140, 140, 140]) }
  const inside = { nodeId: 'in', unit: 'mM', values: Float64Array.from([10, 14, 28]) }

  it('runs from none at zero to full at the most any compartment holds, by default', async () => {
    const { concentrationTints } = await import('../../../../src/services/bioView/speciesScales.js')
    const tint = concentrationTints([outside, inside], [0, 2])
    expect(tint('out', 0)).toBe(1)
    expect(tint('in', 0)).toBeCloseTo(10 / 140)
    expect(tint('in', 2)).toBeCloseTo(0.2)
    // A compartment it doesn't know isn't tinted.
    expect(tint('elsewhere', 0)).toBeNull()
  })

  it('scales only over the stretch played, clamping points outside it', async () => {
    const { concentrationTints } = await import('../../../../src/services/bioView/speciesScales.js')
    const tint = concentrationTints([inside], [0, 1])
    expect(tint('in', 1)).toBe(1)
    expect(tint('in', 2)).toBe(1)
  })

  it('on a log scale, puts the least held at none and the most at full', async () => {
    const { concentrationTints } = await import('../../../../src/services/bioView/speciesScales.js')
    const calcium = { nodeId: 'cyto', unit: 'mM', values: Float64Array.from([1e-4, 1e-3, 0]) }
    const bath = { nodeId: 'bath', unit: 'mM', values: Float64Array.from([1, 1, 1]) }
    const tint = concentrationTints([calcium, bath], [0, 2], { mode: 'log' })
    expect(tint('cyto', 0)).toBe(0)
    expect(tint('cyto', 1)).toBeCloseTo(0.25)
    expect(tint('bath', 0)).toBe(1)
    // None held is no tint, not a log of zero.
    expect(tint('cyto', 2)).toBe(0)
    // One value held throughout is full.
    expect(concentrationTints([bath], [0, 2], { mode: 'log' })('bath', 0)).toBe(1)
  })

  it('per compartment, runs each between its own least and most, a steady one halfway', async () => {
    const { concentrationTints } = await import('../../../../src/services/bioView/speciesScales.js')
    const tint = concentrationTints([outside, inside], [0, 2], { mode: 'compartment' })
    expect(tint('in', 0)).toBe(0)
    expect(tint('in', 1)).toBeCloseTo(4 / 18)
    expect(tint('in', 2)).toBe(1)
    expect(tint('out', 1)).toBe(0.5)
  })

  it('compares only one unit, and leaves points with no value untinted', async () => {
    const { concentrationTints } = await import('../../../../src/services/bioView/speciesScales.js')
    const micro = { nodeId: 'micro', unit: 'uM', values: Float64Array.from([5000, NaN, 5000]) }
    const tint = concentrationTints([outside, inside, micro], [0, 2], { unit: 'mM' })
    expect(tint('micro', 0)).toBeNull()
    expect(tint('out', 0)).toBe(1)
    expect(concentrationTints([micro], [0, 2])('micro', 1)).toBeNull()
    expect(concentrationTints([{ ...inside, values: Float64Array.from([0, 0, 0]) }], [0, 2])('in', 0)).toBe(0)
  })
})
