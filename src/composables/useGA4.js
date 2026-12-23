const MEASUREMENT_ID = 'G-82PSN5PXQK'
const enabled =
  import.meta.env.PROD &&
  (typeof __IS_ELECTRON__ === 'undefined' || !__IS_ELECTRON__) &&
  window.location.hostname === 'phlynx.com'

function gtag() {
  window.dataLayer.push(arguments)
} // must be `arguments`; gtag.js ignores plain objects

export function initAnalytics() {
  if (!enabled) return
  window.dataLayer = window.dataLayer || []
  gtag('js', new Date())
  gtag('config', MEASUREMENT_ID, { send_page_view: false })
  const s = document.createElement('script')
  s.async = true
  s.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`
  document.head.appendChild(s)
}

/**
 * Sends an analytics event to GA4, or logs it to the console where analytics is off.
 *
 * @param {string} name
 * @param {Object} [params]
 */
const trackEvent = (name, params = {}) =>
  enabled ? gtag('event', name, params) : console.debug(`[analytics] ${name}`, params)

/**
 * Sends a page view to GA4, where analytics is on. The address goes without its fragment, which holds the whole model
 * when a link opens one.
 *
 * @param {{ path: string }} to - The route arrived at.
 * @param {string} pageTitle
 */
const trackPageView = (to, pageTitle) =>
  enabled &&
  gtag('event', 'page_view', {
    page_title: pageTitle,
    page_location: window.location.origin + window.location.pathname + window.location.search,
    page_category: to.path.startsWith('/docs')
      ? 'Documentation'
      : to.path.startsWith('/about')
      ? 'About'
      : 'Workflow Builder',
  })

/** The analytics senders; the same two functions for every caller. */
export function useGA4() {
  return { trackEvent, trackPageView }
}
