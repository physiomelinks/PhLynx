import { describe, expect, it } from 'vitest'

import { describeIncompletePorts, isBlankPort, isIncompletePort, isMissingFactor } from '../../../src/utils/portChecks'

const annotated = (variables = []) => ({ label: '', variables, annotation: { subject: 'urn:m#v' } })

describe('portChecks', () => {
  it('tells a blank port from an incomplete one', () => {
    expect(isBlankPort({ label: ' ', variables: [] })).toBe(true)
    expect(isBlankPort(annotated())).toBe(false)
    expect(isIncompletePort({ label: 'flow', variables: [] })).toBe(true)
    expect(isIncompletePort({ label: '', variables: ['x'] })).toBe(true)
    expect(isIncompletePort({ label: 'flow', variables: ['x'] })).toBe(false)
    expect(isIncompletePort({ label: '', variables: [] })).toBe(false)
    expect(isIncompletePort(annotated())).toBe(true)
  })

  it('finds a Multiply variable without its factor', () => {
    const port = { label: 'p', variables: ['x'], multiportType: 'Multiply', multiplyFactor: '' }
    expect(isMissingFactor(port)).toBe(true)
    expect(isMissingFactor({ ...port, multiplyFactor: 2 })).toBe(false)
    expect(isMissingFactor({ label: 'p', variables: ['x'], multiportType: 'None' })).toBe(false)
  })

  it('says what incomplete ports need', () => {
    expect(describeIncompletePorts([])).toBe('')
    expect(describeIncompletePorts([{ label: 'a' }, { label: 'b' }, annotated()])).toBe(
      '2 ports need a label and at least one variable. 1 annotated port needs a variable.',
    )
  })
})
