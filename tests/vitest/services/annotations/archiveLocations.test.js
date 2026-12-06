import { describe, expect, it } from 'vitest'

import { mathRefFromSidecarLocation, sidecarLocation } from '../../../../src/services/annotations/archiveLocations.js'

describe('sidecar locations', () => {
  it('maps a mathRef to annotations/<file>/<component>.ttl and back', () => {
    expect(sidecarLocation('porter.cellml:porter')).toBe('annotations/porter.cellml/porter.ttl')
    expect(mathRefFromSidecarLocation('annotations/porter.cellml/porter.ttl')).toBe('porter.cellml:porter')
    expect(mathRefFromSidecarLocation('annotations.ttl')).toBeNull()
    expect(mathRefFromSidecarLocation('other/porter.cellml/porter.ttl')).toBeNull()
    expect(sidecarLocation('no-component')).toBeNull()
  })
})
