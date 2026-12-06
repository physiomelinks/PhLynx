import { vi } from 'vitest'

/**
 * Lays out a row of controls, as happy-dom lays out nothing: an element with the class is as wide as its width, and
 * its contents as wide as a fixed width for each child it shows. Restore with `vi.restoreAllMocks()`.
 *
 * @param {string} rowClass The row's class.
 * @param {number} [controlWidth=30] Each shown child's width.
 * @returns {{ width: number }} The row's width, 1000 to begin with, to change as a test needs.
 */
export function stubRowLayout(rowClass, controlWidth = 30) {
  const row = { width: 1000 }
  const shown = (el) =>
    [...el.children].filter((child) => child.style.display !== 'none' && child.tagName !== 'TEMPLATE')
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function () {
    return this.classList.contains(rowClass) ? shown(this).length * controlWidth : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function () {
    return this.classList.contains(rowClass) ? row.width : 0
  })
  return row
}
