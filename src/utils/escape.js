/**
 * Escapes text for the languages PhLynx writes it into: HTML for toasts, XML for exported files, and regular
 * expressions.
 */

/**
 * Escapes text for HTML, such as the values a toast message built as HTML quotes.
 *
 * @param {string} text
 * @returns {string}
 */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Escapes text for XML content and attribute values.
 *
 * @param {*} value
 * @param {Object} [options]
 * @param {boolean} [options.apostrophes=true] - Whether to escape `'` too. Text between tags or in a double-quoted
 *   attribute doesn't need it; the SED-ML writer leaves it, so XPaths keep their single quotes, as does the OMEX
 *   manifest.
 * @returns {string}
 */
export function escapeXml(value, { apostrophes = true } = {}) {
  const escaped = String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
  return apostrophes ? escaped.replace(/'/g, '&apos;') : escaped
}

/**
 * Escapes text to match itself literally in a regular expression.
 *
 * @param {string} text
 * @returns {string}
 */
export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
