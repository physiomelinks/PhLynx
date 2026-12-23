// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { analyzeMathXml } from '../../../src/services/math/analyzeMath.js'
import { reconcileRows } from '../../../src/services/math/reconcileRows.js'
import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { generateFlattenedModel } from '../../../src/utils/cellml.js'
import { patchUnderscoreTagSelectors } from '../helpers/happyDom.js'
import { ensureLibCellmlReady } from '../helpers/libcellml-bootstrap.js'

const UNITS = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="units">
  <units name="per_second"><unit units="second" exponent="-1"/></units>
</model>`
/** dq/dt = <rate>: one constant, named rate. */
const fillXml = (name, rate) => `<model xmlns="http://www.cellml.org/cellml/2.0#" name="${name}">
  <component name="${name}">
    <variable name="t" units="second" interface="public"/>
    <variable name="${rate}" units="per_second" interface="public"/>
    <variable name="q" units="dimensionless" initial_value="0" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><apply><diff/><bvar><ci>t</ci></bvar><ci>q</ci></apply><ci>${rate}</ci></apply>
    </math>
  </component>
</model>`

describe("a flattened model's instance parameters, where names would clash (#710)", () => {
  let store
  let restoreSelectors

  beforeAll(async () => {
    restoreSelectors = patchUnderscoreTagSelectors()
    await ensureLibCellmlReady()
  }, 120000)

  afterAll(() => restoreSelectors?.())

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath('file:fill_R', fillXml('fill_R', 'R'))
    store.addMath('file:fill_x_R', fillXml('fill_x_R', 'x_R'))
  })

  /** An instance of a math, its one constant set to value. */
  function buildNode(name, mathRef, rate, value) {
    const xml = store.availableMath.get(mathRef)
    const values = { [rate]: value, q_init: '0' }
    const rows = reconcileRows(analyzeMathXml(xml)).map((row) =>
      row.name in values ? { ...row, value: values[row.name] } : row,
    )
    return {
      id: name,
      type: 'instanceNode',
      data: { name, mathRef, variables: rows, ports: [] },
    }
  }

  it("keeps each value, giving a constant named as another's parameter its instance's name", async () => {
    // x.R and y.R are x_R and y_R; z's own x_R would be x.R's.
    const nodes = [
      buildNode('x', 'file:fill_R', 'R', '1'),
      buildNode('y', 'file:fill_R', 'R', '2'),
      buildNode('z', 'file:fill_x_R', 'x_R', '3'),
    ]
    const text = await (await generateFlattenedModel(nodes, [], store)).text()
    const parameters = text.match(/<component name="instance_parameters"[^>]*>([\s\S]*?)<\/component>/)[1]
    const named = Object.fromEntries(
      [...parameters.matchAll(/name="(\w+)" units="\w+" initial_value="([^"]+)"/g)].map((m) => [m[1], m[2]]),
    )
    expect(named).toEqual({
      x_R: '1',
      y_R: '2',
      z_x_R: '3',
      x_q_init: '0',
      y_q_init: '0',
      z_q_init: '0',
    })
  })
})
