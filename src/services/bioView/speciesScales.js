/**
 * The scales species mode draws a run's results with: how wide a path's flow is drawn, and how strongly a species'
 * concentration tints its compartments and chips.
 */

import { clamp } from '../../utils/misc.js'

/**
 * The share of the flows compared, over a stretch of a run, that the widest path stands for when brief spikes are
 * left out: the few points above it, as a solver's first step or an upstroke are, are drawn as wide and no wider, so
 * they don't flatten the rest.
 */
const FLOW_SCALE_QUANTILE = 0.99

/**
 * Gives the size of flow drawn widest over a stretch of a run, for each group of flows compared with one another, so
 * a width means the same from one point to the next.
 *
 * @param {Iterable<{key: *, species: string, values: ArrayLike<number>}>} flows - Each path's or exchange's flow over
 *   the run, and what it is known by.
 * @param {number[]} range - The stretch's first and last points.
 * @param {Object} [options]
 * @param {'species'|'path'|'all'} [options.group='species'] - What a path's width is compared with, each telling
 *   something else: 'species', the flows of its own species, so one with small flows isn't drawn thin beside one with
 *   large; 'path', its own flow alone, so every path shows its own course; 'all', every flow, so the paths that carry
 *   most stand out.
 * @param {boolean} [options.spikes=false] - Whether the largest size sets the scale, brief spikes and all, in place
 *   of FLOW_SCALE_QUANTILE of the sizes.
 * @returns {(flow: {key: *, species: string}) => number} The size drawn widest for a flow; 0 where nothing flows.
 */
export function flowScales(flows, [first, last], { group = 'species', spikes = false } = {}) {
  const groupOf = (flow) => (group === 'all' ? 'all' : group === 'path' ? flow.key : flow.species)
  const sizes = new Map()
  for (const flow of flows) {
    const { values } = flow
    const name = groupOf(flow)
    const end = Math.min(last, values.length - 1)
    const own = sizes.get(name) ?? sizes.set(name, []).get(name)
    for (let index = Math.max(0, first); index <= end; index++) {
      const size = Math.abs(values[index])
      if (Number.isFinite(size)) own.push(size)
    }
  }
  const scales = new Map()
  for (const [name, own] of sizes) {
    const sorted = Float64Array.from(own).sort()
    const most = sorted[sorted.length - 1] ?? 0
    // The size at the quantile, or the largest where so few points flow that it is none.
    const at = spikes
      ? most
      : (sorted[Math.min(sorted.length - 1, Math.floor(FLOW_SCALE_QUANTILE * sorted.length))] ?? 0)
    scales.set(name, at > 0 ? at : most)
  }
  return (flow) => scales.get(groupOf(flow)) ?? 0
}

/**
 * How a focused species' concentration is turned into its compartments' tint: 'linear', none at zero and full at the
 * most any compartment holds; 'log', between the least and most held, on a log scale, so a small amount still shows;
 * 'compartment', each between its own least and most, so its course shows, though compartments can't be compared.
 */
export const TINT_MODES = Object.freeze(['linear', 'log', 'compartment'])

/** How much of a compartment's colour its species' tint takes at full concentration, so names over it stay legible. */
const TINT_MAX = 0.55

/**
 * A compartment's tint, as a CSS colour: the species' colour, as strong as its concentration.
 *
 * @param {string} colour - The species', any CSS colour.
 * @param {number} intensity - From 0 to 1, from concentrationTints.
 * @returns {string}
 */
export const tintColour = (colour, intensity) =>
  `color-mix(in srgb, ${colour} ${Math.round(TINT_MAX * intensity * 1000) / 10}%, transparent)`

/** How much of its species' colour a chip's fill takes, from the least to the most its compartment holds. */
const CHIP_TINT = Object.freeze({ min: 0.06, max: 0.6 })

/**
 * How much of its species' colour a chip's fill takes, as a CSS percentage: as strong as what its compartment holds.
 *
 * @param {number} intensity - From 0 to 1, from concentrationTints.
 * @returns {string}
 */
export const chipTintShare = (intensity) =>
  `${Math.round((CHIP_TINT.min + (CHIP_TINT.max - CHIP_TINT.min) * intensity) * 1000) / 10}%`

/**
 * Gives how strongly each compartment is tinted by its concentration of a species over a stretch of a run, so a tint
 * means the same from one point to the next. Shared scales compare only the series in one unit; the rest aren't tinted.
 *
 * @param {Iterable<{nodeId: string, values: ArrayLike<number>, unit?: string}>} series - Each compartment's
 *   concentration over the run.
 * @param {number[]} range - The stretch's first and last points.
 * @param {Object} [options]
 * @param {'linear'|'log'|'compartment'} [options.mode='linear'] - See TINT_MODES.
 * @param {string} [options.unit] - The unit compared; every series' when not given.
 * @returns {(nodeId: string, index: number) => number|null} The tint, from 0 to 1, at a point; null for no tint.
 */
export function concentrationTints(series, [first, last], { mode = 'linear', unit } = {}) {
  const compared = [...series].filter((entry) => unit === undefined || entry.unit === unit)
  const valuesOf = new Map(compared.map((entry) => [entry.nodeId, entry.values]))
  const extentOf = (values, keep = () => true) => {
    let low = Infinity
    let high = -Infinity
    for (let index = Math.max(0, first); index <= Math.min(last, values.length - 1); index++) {
      const value = values[index]
      if (!Number.isFinite(value) || !keep(value)) continue
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
    return { low, high }
  }
  if (mode === 'compartment') {
    const extents = new Map(compared.map((entry) => [entry.nodeId, extentOf(entry.values)]))
    return (nodeId, index) => {
      const value = valuesOf.get(nodeId)?.[index]
      if (!Number.isFinite(value)) return null
      const { low, high } = extents.get(nodeId)
      return high > low ? clamp((value - low) / (high - low), 0, 1) : 0.5
    }
  }
  const isLog = mode === 'log'
  let low = Infinity
  let high = -Infinity
  for (const { values } of compared) {
    const extent = extentOf(values, isLog ? (value) => value > 0 : undefined)
    low = Math.min(low, extent.low)
    high = Math.max(high, extent.high)
  }
  return (nodeId, index) => {
    const value = valuesOf.get(nodeId)?.[index]
    if (!Number.isFinite(value)) return null
    if (!isLog) return high > 0 ? clamp(value / high, 0, 1) : 0
    if (!(value > 0) || !(high > 0)) return 0
    return high > low ? clamp(Math.log10(value / low) / Math.log10(high / low), 0, 1) : 1
  }
}
