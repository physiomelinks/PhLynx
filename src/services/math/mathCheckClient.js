/**
 * Checks math in the libCellML worker (services/libcellml), which falls back to the main thread where Workers are
 * unavailable.
 */
import { withLibraryUnits } from './checkMath'
import { runLibCellML } from '../libcellml/libcellmlClient'

/**
 * Checks a math on its own, with the library's units, off the main thread (see checkModel for what it finds).
 *
 * @param {string} mathXml - A math as libraryStore keeps it.
 * @param {Map<string, Array<Object>>} unitDefinitions - The library's, as libraryStore.unitDefinitions.
 * @returns {Promise<{ invalid: string[], imbalances: string[] }>}
 */
export function checkMathInBackground(mathXml, unitDefinitions) {
  return runLibCellML('checkModel', withLibraryUnits(mathXml, unitDefinitions))
}

/** How many crashes locateImbalancesInBackground narrows down before giving up. */
const MAX_CRASH_RETRIES = 40

/**
 * Finds which of a math's equations have units that don't balance, off the main thread (see locateImbalances).
 *
 * When an equation crashes libCellML's Analyser, the worker drops its libCellML instance and the next request loads a
 * new one, so no check runs on memory a crash may have corrupted. The equations that crashed are narrowed down by
 * halves, each check on a new instance, until one is left; it's then left out, and the search runs again.
 *
 * @param {string} mathXml - A math as libraryStore keeps it.
 * @param {Map<string, Array<Object>>} unitDefinitions - The library's, as libraryStore.unitDefinitions.
 * @returns {Promise<Array<{ equation: number, imbalances: string[] }>>}
 */
export async function locateImbalancesInBackground(mathXml, unitDefinitions) {
  const xml = withLibraryUnits(mathXml, unitDefinitions)
  const exclude = []
  // Equations known to crash the Analyser together, while narrowing them down.
  let suspects = null
  for (let attempt = 0; attempt <= MAX_CRASH_RETRIES; attempt++) {
    try {
      if (!suspects) return await runLibCellML('locateImbalances', xml, { exclude })
      if (suspects.length === 1) {
        exclude.push(suspects[0])
        suspects = null
        continue
      }
      const firstHalf = suspects.slice(0, Math.ceil(suspects.length / 2))
      await runLibCellML('locateImbalances', xml, { exclude, within: firstHalf })
      // The first half doesn't crash it, so the second half holds an equation that does.
      suspects = suspects.slice(firstHalf.length)
    } catch (error) {
      if (!error?.crashed) throw error
      suspects = error.crashed
    }
  }
  throw new Error("libCellML's Analyser crashed on too many of this math's equations")
}
