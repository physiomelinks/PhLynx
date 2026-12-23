import { useAppSettings } from './useAppSettings'
import { useLibraryStore } from '../stores/libraryStore'

/**
 * Shows units names as the units dialog does: expanded to CellML's built-in units ("10⁻³ V") or to SI base units,
 * as the Units suggestion format setting says. A name the library can't expand, or a dimensionless one, shows as it is.
 *
 * @returns {{displayUnit: (name: string) => string}}
 */
export function useUnitDisplay() {
  const store = useLibraryStore()
  const { settings } = useAppSettings()

  /**
   * Gets how a units name shows.
   *
   * @param {string} name
   * @returns {string}
   */
  function displayUnit(name) {
    if (!name) return ''
    const expansions = settings.unitDisplay === 'base' ? store.unitExpansions : store.builtInUnitExpansions
    const expansion = expansions?.get(name)
    return expansion && expansion !== 'dimensionless' ? expansion : name
  }

  return { displayUnit }
}
