import { beforeAll, describe, expect, it } from 'vitest'

import { checkMath, summariseImbalance, summariseInvalid, unitsNeededBy } from '../../../../src/services/math/checkMath.js'
import { getLibCellML } from '../../../../src/utils/cellml/libcellml.js'
import { mergeUnitDefinitions } from '../../../../src/utils/units.js'
import { UNITS, decay } from '../../fixtures/mathCheck.js'
import { ensureLibCellmlReady } from '../../helpers/libcellml-bootstrap.js'

const DEFINITIONS = mergeUnitDefinitions([UNITS])

describe('unitsNeededBy', () => {
  it('takes the library units the math uses and those they build on, but no built-in units', () => {
    expect([...unitsNeededBy(decay('per_ms'), DEFINITIONS).keys()].sort()).toEqual(['ms', 'per_ms'])
  })

  it('stands an affine units in as its base units', () => {
    expect(unitsNeededBy('<variable name="T" units="celsius"/>', DEFINITIONS).get('celsius')).toEqual([{ units: 'kelvin' }])
  })

  it("leaves out units the math defines itself", () => {
    const xml = '<model><units name="per_second"><unit units="second" exponent="-1"/></units><variable units="per_second"/></model>'
    expect(unitsNeededBy(xml, DEFINITIONS).size).toBe(0)
  })
})

describe('checkMath', () => {
  let libcellml

  beforeAll(async () => {
    await ensureLibCellmlReady()
    libcellml = getLibCellML()
  }, 120000)

  it('finds nothing in valid math whose units balance', () => {
    expect(checkMath(libcellml, decay('per_second'), DEFINITIONS)).toEqual({ invalid: [], imbalances: [] })
  })

  it("doesn't count what only its parameter rows and connections give it", () => {
    // decay has no initial value for x, nor a value for k: the Analyser's errors, not the Validator's.
    expect(checkMath(libcellml, decay('per_second'), DEFINITIONS).invalid).toEqual([])
  })

  it('finds an equation whose sides have different dimensions', () => {
    const { invalid, imbalances } = checkMath(libcellml, decay('second'), DEFINITIONS)
    expect(invalid).toEqual([])
    expect(imbalances.map(summariseImbalance)).toEqual([
      "dx/dt = k*x: 'dx/dt' is in 'metre x second^-1' while 'k*x' is in 'metre x second'.",
    ])
  })

  it('finds a term that should be dimensionless', () => {
    const xml = decay('per_second').replace('<ci>k</ci><ci>x</ci>', '<ci>k</ci><apply><exp/><ci>x</ci></apply>')
    expect(checkMath(libcellml, xml, DEFINITIONS).imbalances.map(summariseImbalance)).toEqual([
      "dx/dt = k*exp(x): 'x' in 'exp(x)' is not dimensionless; 'x' is in 'metre'.",
    ])
  })

  it('finds an equation whose sides differ only in scale', () => {
    expect(checkMath(libcellml, decay('per_ms'), DEFINITIONS).imbalances).toHaveLength(1)
  })

  it('finds math using units the library lacks invalid, and leaves its units unchecked', () => {
    const { invalid, imbalances } = checkMath(libcellml, decay('per_fortnight'), DEFINITIONS)
    expect(invalid.map(summariseInvalid)).toEqual([
      "Variable 'k' has a units reference 'per_fortnight' which is neither standard nor defined in the units library.",
    ])
    expect(imbalances).toEqual([])
  })

  it('finds math using a variable it does not declare invalid', () => {
    // Named twice, reported once.
    const xml = decay('per_second').replace('<ci>k</ci><ci>x</ci>', '<ci>k_typo</ci><ci>k_typo</ci>')
    expect(checkMath(libcellml, xml, DEFINITIONS).invalid.map(summariseInvalid)).toEqual([
      "MathML ci element has the child text 'k_typo' which does not correspond with any variable names.",
    ])
  })
})
