/**
 * The app's version, which Vite defines at build time. Tests and other runs outside Vite may leave it undefined.
 */

/**
 * @returns {string} The release version, such as `0.7.0`, for comparing with what a feed or the last visit names; ''
 *   when undefined.
 */
export function appVersion() {
  return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''
}

/** @returns {string} The version as shown, marked when built from changed files; 'Dev' when undefined. */
export function appVersionLabel() {
  return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ + __BUILD_STATE_MARKER__ : 'Dev'
}
