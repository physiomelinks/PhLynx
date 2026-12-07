import { describe, expect, it } from 'vitest'

import { instanceParameterNames } from '../../../src/utils/cellml.js'

const names = (...pairs) => instanceParameterNames(pairs.map(([instance, name]) => ({ instance, name })))

describe('instanceParameterNames (#710)', () => {
  it('keeps a name no other constant takes', () => {
    expect(names(['x', 'R'], ['y', 'C'])).toEqual(['R', 'C'])
  })

  it("gives constants sharing a name their instances' names", () => {
    expect(names(['x', 'R'], ['y', 'R'], ['y', 'C'])).toEqual(['x_R', 'y_R', 'C'])
  })

  it("gives a constant its instance's name where its own is another's instance name", () => {
    expect(names(['x', 'R'], ['y', 'R'], ['z', 'x_R'])).toEqual(['x_R', 'y_R', 'z_x_R'])
  })

  it('names again until none clash', () => {
    // z.x_R takes z_x_R, which w's own z_x_R then shares.
    expect(names(['x', 'R'], ['y', 'R'], ['z', 'x_R'], ['w', 'z_x_R'])).toEqual(['x_R', 'y_R', 'z_x_R', 'w_z_x_R'])
  })

  it('stops when instance names themselves clash', () => {
    // b_c and c are each shared, so a.b_c and a_b.c both become a_b_c.
    expect(() => names(['a', 'b_c'], ['x', 'b_c'], ['a_b', 'c'], ['y', 'c'])).toThrow(
      'a.b_c and a_b.c would both be instance_parameters/a_b_c',
    )
  })
})
