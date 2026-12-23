import { readFileSync } from 'node:fs'
import { effectScope, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDerivedRows } from '../../../src/composables/useDerivedRows.js'
import { useDefaultParametersStore } from '../../../src/stores/defaultParametersStore.js'
import { notify } from '../../../src/utils/notify.js'

vi.mock('../../../src/utils/notify.js', () => ({ notify: Object.assign(vi.fn(), { warning: vi.fn() }) }))

const RESISTANCE = readFileSync('tests/vitest/fixtures/derivations/derivations/systemic_resistance.cellml', 'utf8')
const MMHG = 133.322
// R_T0 = (MAP − CVP) / Q_T0, with MAP and CVP the derivation's own parameters.
const R_T0 = {
  name: 'R_T0',
  cellml: RESISTANCE,
  entry: {
    name: 'R_T0',
    inputs: { MAP: { data_item: 'MAP' }, CVP: { input_item: 'CVP' }, Q: { parameter: 'Systemic_T/Q_T0' } },
    outputs: { R: 'Systemic_T/R_T0' },
    cellml: 'derivations/systemic_resistance.cellml',
  },
}
const param = (value) => ({ value, units: 'mmHg', data_reference: '', extra: {} })

describe('useDerivedRows', () => {
  let scope
  let nodes
  const rowValue = (name) => Number(nodes.value[0].data.variables.find((row) => row.name === name).value)

  beforeEach(() => {
    setActivePinia(createPinia())
    nodes = ref([
      {
        id: 'n1',
        data: {
          name: 'Systemic_T',
          variables: [
            { name: 'Q_T0', value: '8e-05', units: 'm3_per_s' },
            { name: 'R_T0', value: '1', units: 'J_s_per_m6', derivation: 'R_T0' },
          ],
        },
      },
    ])
    scope = effectScope()
    scope.run(() => useDerivedRows({ nodes }))
  })

  afterEach(() => {
    scope.stop()
    vi.clearAllMocks()
  })

  it("computes a derived row when the derivations arrive, and again when an input row or own parameter changes", async () => {
    const defaults = useDefaultParametersStore()
    defaults.addDerivationParameters(new Map([['R_T0', new Map([['MAP', param('93')], ['CVP', param('5')]])]]))
    defaults.addDerivations([R_T0])
    await nextTick()
    expect(rowValue('R_T0')).toBeCloseTo((88 * MMHG) / 8e-5, 0)

    nodes.value[0].data.variables = nodes.value[0].data.variables.map((row) => (row.name === 'Q_T0' ? { ...row, value: '1.6e-4' } : row))
    await nextTick()
    expect(rowValue('R_T0')).toBeCloseTo((88 * MMHG) / 1.6e-4, 0)

    defaults.addDerivationParameters(new Map([['R_T0', new Map([['MAP', param('13')], ['CVP', param('5')]])]]))
    await nextTick()
    expect(rowValue('R_T0')).toBeCloseTo((8 * MMHG) / 1.6e-4, 0)
    expect(notify.warning).not.toHaveBeenCalled()
  })

  it('warns once when a derivation cannot be evaluated, keeping the stored value', async () => {
    useDefaultParametersStore().addDerivations([R_T0])
    await nextTick()
    expect(rowValue('R_T0')).toBe(1)
    expect(notify.warning).toHaveBeenCalledTimes(1)
    expect(notify.warning.mock.calls[0][0].message).toMatch(/Derivation R_T0: input 'MAP'/)

    nodes.value[0].data.variables = nodes.value[0].data.variables.map((row) => (row.name === 'Q_T0' ? { ...row, value: '2e-4' } : row))
    await nextTick()
    expect(notify.warning).toHaveBeenCalledTimes(1)
  })
})
