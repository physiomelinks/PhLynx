// @vitest-environment node
// A diagram drawn in the CellDL editor's Reactions panel (0.20261007.0-phlynx.6): A + 2 B + ATP ⇌ C and
// C + ATP ⇌ D, each a composite ChemicalReactionNode bonded straight to its stores, B's coefficient a bondCount of
// 2, and the ATP chemostat a copy beside each reaction. bg2cellml 0.4.0 converts it, numbering the copy. Node with
// xmldom's parser, as in convert.test.js.
import createLibOpenCOR from '@opencor/libopencor'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { createSimulationSession } from '../../../../src/services/simulation/engine.js'
import { BASELINE_SIMULATION_SETTINGS } from '../../../../src/utils/constants.js'
import { ensureLibCellmlReady } from '../../helpers/libcellml-bootstrap.js'
import { celldlFixture, convertAndFlatten, installXmldom } from '../../helpers/celldl.js'

// libOpenCOR gives Node a global Worker, which the library store would start the math worker with; analyse inline.
// libOpenCOR's node build defines a Worker that can't load the libCellML worker, so its operations run here.
vi.mock('../../../../src/services/libcellml/libcellmlClient', () => import('../../helpers/inlineLibcellmlClient.js'))
vi.mock('../../../../src/services/math/mathWorkerClient.js', () => import('../../helpers/inlineMathWorkerClient.js'))

installXmldom()

const DIAGRAM = celldlFixture('reactions_panel.celldl')
const NAME = 'reactions'
const MATH_REF = `${NAME}.cellml:${NAME}`
const STATES = ['q_A_c', 'q_B_c', 'q_C_c', 'q_D_c']
const SETTINGS = { ...BASELINE_SIMULATION_SETTINGS, endingPoint: 10, pointInterval: 0.1 }

describe('a diagram drawn in the Reactions panel', () => {
  let libcellml
  // One libOpenCOR for the file: a second instance in the same page breaks the first.
  let libOpenCOR
  let converted

  beforeAll(async () => {
    ;({ instance: libcellml } = await ensureLibCellmlReady())
    libOpenCOR = await createLibOpenCOR()
    converted = await convertAndFlatten(DIAGRAM, NAME)
  }, 120000)

  it('converts with the full checks, finding no issue', () => {
    expect(converted.result).toMatchObject({ ok: true, errors: [], warnings: [] })
  })

  it('numbers the chemostat copy the panel put beside the second reaction', () => {
    const { elements } = converted.result
    expect(elements['ID-00000007']).toMatchObject({ symbol: 'S_ATP_c', primary: 'u_S_ATP_c' })
    expect(elements['ID-00000013']).toMatchObject({ symbol: 'S_ATP_c_2', primary: 'u_S_ATP_c_2' })
    expect(converted.node.data.variables.map((row) => row.name)).toEqual(expect.arrayContaining(['u_S_ATP_c', 'u_S_ATP_c_2']))
  })

  it('takes B twice for each r1, from its bondCount of 2', () => {
    // B, bonded from its store to the reaction twice, loses twice the reaction's flow (written out in full).
    expect(converted.flat).toMatch(/<ci>v_q_B_c<\/ci>\s*<apply>\s*<minus\/>\s*<apply>\s*<times\/>\s*<cn[^>]*>2<\/cn>/)
    expect(converted.flat).not.toMatch(/<ci>v_q_A_c<\/ci>\s*<apply>\s*<minus\/>\s*<apply>\s*<times\/>\s*<cn[^>]*>2<\/cn>/)
  })

  it('gives a module whose instance flattens and validates, with a state for each species', () => {
    const parser = new libcellml.Parser(false)
    const model = parser.parseModel(converted.flat)
    const validator = new libcellml.Validator()
    validator.validateModel(model)
    const errorCount = validator.errorCount()
    ;[validator, model, parser].forEach((handle) => handle.delete())
    expect(errorCount).toBe(0)
    expect(converted.node.data.variables.map((row) => row.name)).toEqual(expect.arrayContaining(STATES))
  })

  it('runs in libOpenCOR, conserving A + C + D and B + 2 C + 2 D', async () => {
    const session = createSimulationSession({ module: libOpenCOR, cellml: converted.flat })
    try {
      const results = await session.run({ settings: SETTINGS }).promise
      const values = (state) => [...[...results.variables].find(([name]) => name.endsWith(`/${state}`))[1].values]
      const [A, B, C, D] = STATES.map(values)

      expect(A).toHaveLength(101)
      // To the solver's tolerance.
      A.forEach((a, i) => expect(a + C[i] + D[i]).toBeCloseTo(1.02, 5))
      B.forEach((b, i) => expect(b + 2 * C[i] + 2 * D[i]).toBeCloseTo(1.04, 5))
      // Both reactions run: A and B turn into C, and C into D.
      expect(A.at(-1)).toBeLessThan(0.95)
      expect(D.at(-1)).toBeGreaterThan(0.05)
    } finally {
      session.dispose()
    }
  }, 120000)
})
