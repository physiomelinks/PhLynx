import { describe, expect, it } from 'vitest'

import { SOLVER_OPTIONS, changeSolver, isFixedStep } from '../../../../src/services/simulation/sedParameters'

describe('solver choice', () => {
  it('lists every solver by its label', () => {
    expect(SOLVER_OPTIONS[0]).toEqual({ label: 'CVODE', value: 'CVODE' })
    expect(SOLVER_OPTIONS.map(({ value }) => value)).toContain('RungeKutta4')
  })

  it('knows the fixed-step solvers', () => {
    expect(isFixedStep('Euler')).toBe(true)
    expect(isFixedStep('CVODE')).toBe(false)
    expect(isFixedStep('unknown')).toBe(false)
  })

  it('starts the time step afresh moving between CVODE and a fixed-step solver', () => {
    const settings = { solver: 'CVODE', timeStep: 0, pointInterval: 0.5 }
    changeSolver(settings, 'Euler')
    expect(settings).toEqual({ solver: 'Euler', timeStep: 0.05, pointInterval: 0.5 })
    changeSolver(settings, 'CVODE')
    expect(settings).toEqual({ solver: 'CVODE', timeStep: 0, pointInterval: 0.5 })
  })

  it('keeps the time step between two fixed-step solvers, and has none without a point interval', () => {
    const settings = { solver: 'Euler', timeStep: 0.01, pointInterval: 1 }
    changeSolver(settings, 'Heun')
    expect(settings.timeStep).toBe(0.01)
    const unset = { solver: 'CVODE', timeStep: 0 }
    changeSolver(unset, 'Heun')
    expect(unset.timeStep).toBe(0)
  })
})
