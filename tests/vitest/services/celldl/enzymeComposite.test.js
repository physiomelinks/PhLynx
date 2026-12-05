// @vitest-environment node
// An enzyme reaction, E + S ⇌ C ⇌ E + P, drawn two ways: with its reactions bonded straight to composite storage
// nodes (a storage fused with its 0-junction), as the CellDL editor draws it, and with a 0-junction beside each
// storage. bg2cellml 0.3.2 converts the first; both should give the same model. Node with xmldom's parser, as in
// convert.test.js.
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

const STATES = ['q_S_c', 'q_E_c', 'q_C_c', 'q_P_c']
const SETTINGS = { ...BASELINE_SIMULATION_SETTINGS, endingPoint: 10, pointInterval: 0.1 }

const DIAGRAMS = [
  { file: 'enzyme_composite_direct.celldl', drawn: 'bonded straight to composite stores' },
  { file: 'enzyme_canonical.celldl', drawn: 'with a 0-junction beside each store' },
]

describe('an enzyme reaction', () => {
  let libcellml
  // One libOpenCOR for the file: a second instance in the same page breaks the first.
  let libOpenCOR
  // Each drawing's states' values over the run, by name.
  const runs = {}

  beforeAll(async () => {
    ;({ instance: libcellml } = await ensureLibCellmlReady())
    libOpenCOR = await createLibOpenCOR()
  }, 120000)

  describe.each(DIAGRAMS)('drawn $drawn', ({ file }) => {
    it('converts with the full checks, finding no issue', async () => {
      const { result } = await convertAndFlatten(celldlFixture(file), 'enzyme')

      expect(result).toMatchObject({ ok: true, errors: [], warnings: [] })
    }, 120000)

    it('gives a module whose instance flattens and validates, with a state for each species', async () => {
      const { flat, node } = await convertAndFlatten(celldlFixture(file), 'enzyme')

      const parser = new libcellml.Parser(false)
      const model = parser.parseModel(flat)
      const validator = new libcellml.Validator()
      validator.validateModel(model)
      const errorCount = validator.errorCount()
      ;[validator, model, parser].forEach((handle) => handle.delete())
      expect(errorCount).toBe(0)
      expect(node.data.variables.map((row) => row.name)).toEqual(expect.arrayContaining(STATES))
    }, 120000)

    it('runs in libOpenCOR, conserving the enzyme (E + C) and the substrate (S + C + P)', async () => {
      const { flat } = await convertAndFlatten(celldlFixture(file), 'enzyme')
      const session = createSimulationSession({ module: libOpenCOR, cellml: flat })
      try {
        const results = await session.run({ settings: SETTINGS }).promise
        const values = (state) => [...[...results.variables].find(([name]) => name.endsWith(`/${state}`))[1].values]
        const [S, E, C, P] = STATES.map(values)
        runs[file] = { S, E, C, P }

        expect(S).toHaveLength(101)
        // To the solver's tolerance.
        E.forEach((e, i) => expect(e + C[i]).toBeCloseTo(0.1, 5))
        S.forEach((s, i) => expect(s + C[i] + P[i]).toBeCloseTo(1, 5))
        // The reaction runs: substrate turns into product, through the complex.
        expect(Math.max(...C)).toBeGreaterThan(0.01)
        expect(S.at(-1)).toBeLessThan(0.7)
        expect(P.at(-1)).toBeGreaterThan(0.3)
      } finally {
        session.dispose()
      }
    }, 120000)
  })

  it('runs the same either way it is drawn', () => {
    const [direct, canonical] = DIAGRAMS.map(({ file }) => runs[file])
    for (const state of ['S', 'E', 'C', 'P']) {
      direct[state].forEach((value, i) => expect(value).toBeCloseTo(canonical[state][i], 5))
    }
  })
})
