/**
 * Marking elements of the CellDL editor's diagram (see useCelldlEditorHost): a conversion's issues and a brief flash.
 * The marks are classes on the diagram's SVG, so they are cleared before the diagram is serialised and never saved
 * with it.
 */

/** Marks an element a save's conversion had an issue with. */
export const ERROR_CLASS = 'phlynx-celldl-error'
/** Marks an element the live conversion has an issue with, more softly. */
export const LIVE_ISSUE_CLASS = 'phlynx-celldl-issue'
/** Flashes an element the user is taken to. */
export const FLASH_CLASS = 'phlynx-celldl-flash'
const FLASH_MS = 1500

/**
 * The diagram's marks.
 *
 * @param {() => HTMLElement|null} getRoot - The host's root element, once mounted.
 * @param {() => SVGSVGElement|null} svgOf - The editor's diagram.
 * @returns {{highlight: (ids: string[], options?: {isLive?: boolean}) => void, clearHighlights: (classNames?:
 *   string[]) => void, flash: (id: string) => void, whileSerialising: (serialise: () => Promise<string>) =>
 *   Promise<string>}}
 */
export function createDiagramMarks(getRoot, svgOf) {
  // Serialisations under way, which live marks must stay out of.
  let serialising = 0
  let flashTimer = null

  /**
   * Flashes an element for a moment, ending any flash before.
   *
   * @param {string} id
   */
  function flash(id) {
    clearTimeout(flashTimer)
    clearHighlights([FLASH_CLASS])
    const element = svgOf()?.getElementById(id)
    if (!element) return
    element.classList.add(FLASH_CLASS)
    flashTimer = setTimeout(() => element.classList.remove(FLASH_CLASS), FLASH_MS)
  }

  /**
   * Clears the marks and serialises the diagram, keeping live marks off it meanwhile. The editor deselects
   * everything to serialise it.
   *
   * @param {() => Promise<string>} serialise
   * @returns {Promise<string>}
   */
  async function whileSerialising(serialise) {
    clearHighlights()
    serialising += 1
    try {
      return await serialise()
    } finally {
      serialising -= 1
    }
  }

  /**
   * Marks the diagram's elements a conversion has issues with, until the diagram is next serialised or opened, or
   * marked again.
   *
   * @param {string[]} ids - Their SVG ids.
   * @param {Object} [options]
   * @param {boolean} [options.isLive] - The issues are the live conversion's: marked more softly, never while the
   *   diagram is being serialised, and leaving a save's marks alone.
   */
  function highlight(ids, { isLive = false } = {}) {
    if (isLive && serialising) return
    clearHighlights(isLive ? [LIVE_ISSUE_CLASS] : [ERROR_CLASS, LIVE_ISSUE_CLASS])
    const svg = svgOf()
    const className = isLive ? LIVE_ISSUE_CLASS : ERROR_CLASS
    ids.forEach((id) => svg?.getElementById(id)?.classList.add(className))
  }

  /**
   * Clears highlight's marks, and a flash, which must never be saved with the diagram.
   *
   * @param {string[]} [classNames] - The marks to clear; all by default.
   */
  function clearHighlights(classNames = [ERROR_CLASS, LIVE_ISSUE_CLASS, FLASH_CLASS]) {
    for (const className of classNames) {
      getRoot()?.querySelectorAll(`.${className}`).forEach((element) => element.classList.remove(className))
    }
  }

  return { highlight, clearHighlights, flash, whileSerialising }
}
