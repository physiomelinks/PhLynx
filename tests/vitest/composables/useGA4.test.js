import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('useGA4', () => {
  let address

  beforeEach(() => {
    address = window.location.href
    vi.resetModules()
    vi.stubEnv('PROD', true)
    window.dataLayer = []
  })

  afterEach(() => {
    window.happyDOM.setURL(address)
    vi.unstubAllEnvs()
    delete window.dataLayer
  })

  it('leaves the fragment, which holds the model a link opens, out of a page view', async () => {
    window.happyDOM.setURL('https://phlynx.com/?open=omex#UEsDBBQAAAA')
    const { useGA4 } = await import('../../../src/composables/useGA4.js')
    useGA4().trackPageView({ path: '/' }, 'Workspace')

    const [, name, params] = window.dataLayer[0]
    expect(name).toBe('page_view')
    expect(params.page_location).toBe('https://phlynx.com/?open=omex')
  })
})
