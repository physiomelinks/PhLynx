import { describe, expect, it } from 'vitest'

import { nodeDataForCopy, withAnnotationData } from '../../../../src/services/annotations/nodeData.js'
import { resolveBioRole } from '../../../../src/services/bioView/roles.js'
import { toySidecar } from '../../helpers/toy/toyModel.js'


describe('physiological roles bound to a template site', () => {
  it('gives the site a node is bound to, and the site’s role', () => {
    const data = { name: 'p', bioView: { site: 'bt-x1/cell.apical', order: 0 } }
    expect(resolveBioRole(data, { siteRole: 'membraneProtein' })).toMatchObject({
      role: 'membraneProtein',
      source: 'site',
      site: 'bt-x1/cell.apical',
    })
  })

  it('leaves site out when a node is bound to none', () => {
    expect(resolveBioRole({ name: 'p', bioView: { role: 'region' } })).not.toHaveProperty('site')
    for (const site of ['', 42, null, { instance: 'bt-x1' }]) {
      expect(resolveBioRole({ name: 'p', bioView: { role: 'region', site } })).not.toHaveProperty('site')
    }
  })

  it('keeps the sidecar’s role on a site no piece offers', async () => {
    const sidecar = await toySidecar('porter')
    const bound = { name: 'porter', bioView: { site: 'bt-x1/cell.basolateral' } }
    expect(resolveBioRole(bound, { sidecar })).toMatchObject({
      role: 'membraneProtein',
      source: 'sidecar',
      site: 'bt-x1/cell.basolateral',
    })
  })

  it('keeps the site when a node is rebuilt, and drops it from a pasted copy', () => {
    const bioView = { role: 'membraneProtein', skin: 'pump', site: 'bt-x1/cell.apical', order: 1 }
    expect(withAnnotationData({}, { name: 'p', bioView }).bioView).toEqual(bioView)
    expect(nodeDataForCopy({ name: 'p', bioView }).bioView).toEqual({ skin: 'pump' })
  })
})
