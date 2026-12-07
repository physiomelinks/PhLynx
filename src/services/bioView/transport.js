/**
 * What a membrane protein carries across its membrane, for the arrows on its symbol. The annotations
 * say which species cross, but not which way: that is the sign of the protein's flows, known once the
 * model has run.
 *
 * Flows follow the convention of PhLynx's modules: a molar flow (per membrane area or not)
 * annotated as in a place is the rate into that place, since compartments add up the flows coupled to them
 * (dc/dt = Γ·Σv). So a positive flow inside the cell means the species is going in.
 */

import { displayLabel } from '../annotations/labels.js'
import { isMolarFlow } from '../annotations/iris.js'
import { sideOf } from './sides.js'

/**
 * Finds the species a protein carries across its membrane: those with a molar flow both inside the cell
 * and outside it.
 *
 * @param {Object|null} sidecar - From parseSidecar.
 * @returns {Array<{species: string, label: string, inside: string, outside: string}>} With the names of the
 *   flow variables on each side, in the order the sidecar first gives them.
 */
export function transportedSpecies(sidecar) {
  const flows = new Map()
  for (const { variable, property, species, location } of sidecar?.variables ?? []) {
    if (!isMolarFlow(property) || species?.length !== 1) continue
    const side = sideOf(location)
    if (side !== 'inside' && side !== 'outside') continue
    const entry = flows.get(species[0]) ?? { species: species[0], label: displayLabel(species[0]) }
    entry[side] ??= variable
    flows.set(species[0], entry)
  }
  return [...flows.values()].filter((entry) => entry.inside && entry.outside)
}

/** Each run's largest flow, so a direction read at every point of a playback scans its values once. */
const largestFlows = new WeakMap()
const largestFlow = (values) => {
  let largest = largestFlows.get(values)
  if (largest === undefined) {
    largest = 0
    for (const value of values) if (Number.isFinite(value)) largest = Math.max(largest, Math.abs(value))
    largestFlows.set(values, largest)
  }
  return largest
}

/**
 * Tells which way a species was going, from its flow into the cell at a point of a run: its end, unless told.
 *
 * @param {ArrayLike<number>|null|undefined} inward - The inside flow's values over the run.
 * @param {number} [tolerance=1e-9] - Flows smaller than this share of the run's largest count as none, so a flow in
 *   any unit (mol/s across one neuron's membrane is around 1e-15) has a direction.
 * @param {number|null} [index] - The point of the run; its last by default.
 * @returns {'in'|'out'|null} null without a run, or when nothing is flowing.
 */
export function flowDirection(inward, tolerance = 1e-9, index = null) {
  if (!inward?.length) return null
  const flow = inward[index ?? inward.length - 1]
  if (!Number.isFinite(flow) || flow === 0) return null
  if (Math.abs(flow) <= tolerance * largestFlow(inward)) return null
  return flow > 0 ? 'in' : 'out'
}
