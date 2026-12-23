/**
 * Ontology labels for annotation chips. A provider asks its sources in order, so another source can be placed
 * ahead of the built-in table later.
 */

import { GO, OPB, SBO, canonicalCurie } from './iris.js'
import { SPECIES_LABELS } from './species.js'

// Species' labels are the pinned species table's (SPECIES_LABELS), the default provider's next source.
export const BUILT_IN_LABELS = new Map([
  // OPB properties (ids TO-VERIFY, see iris.js)
  [OPB.concentration, 'concentration'],
  [OPB.amount, 'amount'],
  [OPB.molarFlowRate, 'molar flow rate'],
  [OPB.amountDensityFlowRate, 'concentration flow rate'],
  [OPB.fluidVolume, 'fluid volume'],
  [OPB.spatialArea, 'spatial area'],
  [OPB.chemicalPotential, 'chemical potential'],
  [OPB.electricalPotential, 'electrical potential'],
  [OPB.chargeFlowRate, 'charge flow rate'],
  // GO cellular components, activities and processes
  [GO.cytoplasm, 'cytoplasm'],
  [GO.extracellularRegion, 'extracellular region'],
  [GO.plasmaMembrane, 'plasma membrane'],
  [GO.glucoseSodiumSymporter, 'glucose:sodium symporter activity'],
  [GO.glucoseTransporter, 'D-glucose transmembrane transporter activity'],
  [GO.sodiumPotassiumAtpase, 'P-type sodium:potassium-exchanging transporter activity'],
  [GO.inwardRectifierPotassiumChannel, 'inward rectifier potassium channel activity'],
  [GO.glycolysis, 'glycolytic process'],
  // SBO
  [SBO.process, 'process'],
  [SBO.biochemicalReaction, 'biochemical reaction'],
  [SBO.nonCovalentBinding, 'non-covalent binding'],
  [SBO.degradation, 'degradation'],
  [SBO.physicalCompartment, 'physical compartment'],
])

/**
 * A label source backed by a Map of CURIE to label.
 *
 * @param {Map<string, string>} table
 * @returns {{ labelFor: (curie: string) => string|undefined }}
 */
export function createTableSource(table) {
  return { labelFor: (curie) => table.get(curie) }
}

/**
 * Creates a label provider that asks each source in turn, by canonical CURIE.
 *
 * @param {Array<{ labelFor: Function }>} sources - Earlier sources win.
 * @returns {{ labelFor: (iriOrCurie: string) => string|undefined, addSource: (source: object, options?: object) => void }}
 */
export function createLabelProvider(sources = [createTableSource(BUILT_IN_LABELS), createTableSource(SPECIES_LABELS)]) {
  const ordered = [...sources]
  return {
    labelFor(iriOrCurie) {
      const curie = canonicalCurie(iriOrCurie)
      for (const source of ordered) {
        const label = source.labelFor(curie)
        if (label) return label
      }
      return undefined
    },
    addSource(source, { isFallback = false } = {}) {
      if (isFallback) ordered.push(source)
      else ordered.unshift(source)
    },
  }
}

const defaultProvider = createLabelProvider()

/**
 * Looks up a label with the default provider.
 *
 * @param {string} iriOrCurie
 * @returns {string|undefined}
 */
export function labelFor(iriOrCurie) {
  return defaultProvider.labelFor(iriOrCurie)
}

/**
 * Returns a display label, falling back to the CURIE.
 *
 * @param {string} iriOrCurie
 * @returns {string}
 */
export function displayLabel(iriOrCurie) {
  return labelFor(iriOrCurie) ?? canonicalCurie(iriOrCurie)
}

/**
 * Puts a source ahead of the default provider's built-in table, or after every source as a fallback.
 *
 * @param {{ labelFor: Function }} source
 * @param {Object} [options]
 * @param {boolean} [options.isFallback] - Asked only when no other source has a label.
 */
export function addLabelSource(source, options) {
  defaultProvider.addSource(source, options)
}
