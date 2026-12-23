import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const mocks = vi.hoisted(() => ({ resolve: vi.fn() }))
vi.mock('../../../src/services/export/boundaryValues', () => ({
  resolveBoundaryValuesOrNull: mocks.resolve,
  storeOptions: () => ({}),
}))

import { useParameterIssues } from '../../../src/composables/useParameterIssues.js'

/** Sets the issues up for one instance, `n1`, with rows and ports as given. */
function setUp({
  rows = [],
  ports = [],
  resolved = null,
  isModule = false,
  table = { unsetCount: 0, clashCount: 0 },
} = {}) {
  mocks.resolve.mockReset()
  mocks.resolve.mockReturnValue(resolved)
  const parameterRows = ref(rows)
  const editablePorts = ref(ports)
  const nodes = ref([
    { id: 'n1', data: { mathRef: 'f:c', variables: [], ports: [] } },
    { id: 'n2', data: {} },
  ])
  const edges = ref([])
  const store = { availableUnitNames: new Set(['second', 'metre']), getMathAnalysis: vi.fn(() => null) }
  const issues = useParameterIssues({
    store,
    instance: {
      id: ref('n1'),
      mathRef: ref('f:c'),
      rows: parameterRows,
      ports: editablePorts,
      variableKinds: ref(new Map()),
      isMissingUnits: (row) => !row.units,
    },
    canvas: { nodes, edges },
    celldl: { isModule: ref(isModule), table: ref(table) },
    portChecks: {
      isBlankPort: (port) => !port.label && !port.variables?.length,
      isIncompletePort: (port) => !!port.label !== !!port.variables?.length,
    },
  })
  return { issues, store, parameterRows, nodes }
}

/** A resolveBoundaryValues result for `n1`. */
function resolvedFor(status, { ignored = [], emptySums = [] } = {}) {
  return {
    status: new Map([['n1', new Map(Object.entries(status))]]),
    ignored: new Map([['n1', new Set(ignored)]]),
    emptySums: new Map([['n1', new Set(emptySums)]]),
  }
}

describe('useParameterIssues', () => {
  it('chips each kind of row issue, in order, with its count', () => {
    const { issues } = setUp({
      rows: [
        { name: 'a', type: 'constant', value: '', units: '' },
        { name: 'b', type: 'constant', value: '1', units: 'furlong' },
        { name: 'c', type: 'constant', value: '2', units: 'second' },
      ],
      resolved: resolvedFor({ c: { state: 'missing' } }),
    })
    expect(issues.issueChips.value.map(({ key, count, label }) => [key, count, label])).toEqual([
      ['units', 1, '1 variable missing units'],
      ['values', 1, '1 value required'],
      ['unconnected', 1, '1 boundary condition not connected'],
      ['unknown', 1, '1 unit not in library'],
    ])
    expect(issues.getUnitsNotice({ units: 'furlong' })).toBe('"furlong" isn\'t defined in the units library')
  })

  it('previews the connection with only complete ports on the edited instance', () => {
    const rows = [{ name: 'x', type: 'variable', value: '', units: 'second' }]
    const complete = { label: 'p', variables: ['x'] }
    const { issues } = setUp({ rows, ports: [complete, { label: 'q' }, {}], resolved: resolvedFor({}) })
    issues.connectionStatus.value
    const [canvasNodes] = mocks.resolve.mock.calls[0]
    expect(canvasNodes[0].data).toMatchObject({ variables: rows, ports: [complete] })
  })

  it('lists the rows a connection supplies, and why their values are ignored', () => {
    const { issues } = setUp({
      rows: [
        { name: 'q', type: 'constant', value: '1', units: 'second' },
        { name: 'v0', type: 'constant', value: '1', units: 'second' },
        { name: 's', type: 'constant', value: '1', units: 'second' },
      ],
      resolved: resolvedFor(
        { q: { state: 'connected', from: ['A'] }, v0: { state: 'drivenInitial', from: ['B'] } },
        { ignored: ['q', 's'], emptySums: ['s'] },
      ),
    })
    expect([...issues.connectionSuppliedNames.value]).toEqual(['q', 'v0', 's'])
    expect(issues.ignoredNotices.value.get('q')).toBe('Set by A: this value is ignored on export')
    expect(issues.ignoredNotices.value.get('v0')).toBe('Its store is set by B, so this initial value is ignored')
    expect(issues.ignoredNotices.value.get('s')).toMatch(/^Sums its connections, and none are connected/)
    expect(issues.issueChips.value.map((chip) => [chip.key, chip.count])).toEqual([['ignored', 3]])
    expect(issues.issueMatchers.ignored({ name: 'q' })).toBe(true)
  })

  it('has no connection status when the canvas cannot be resolved', () => {
    const { issues } = setUp({ rows: [{ name: 'a', type: 'variable', units: 's' }], resolved: null })
    expect(issues.connectionStatus.value).toEqual(new Map())
    expect(issues.ignoredNotices.value.size).toBe(0)
  })

  it('flags a state initialised from a variable that changes over time', () => {
    const { issues } = setUp({
      rows: [
        { name: 'v', type: 'state', stateRole: 'state', initialiser: 't_var', units: 'second' },
        { name: 't_var', type: 'variable', units: 'second' },
      ],
      resolved: resolvedFor({}),
    })
    expect(issues.issueChips.value.map((chip) => chip.key)).toContain('initialiser')
  })

  it("shows the CellDL tab's chips for a diagram's module", () => {
    const { issues } = setUp({
      rows: [{ name: 'a', type: 'constant', value: '', units: '' }],
      isModule: true,
      table: { unsetCount: 2, clashCount: 1 },
    })
    expect(issues.issueChips.value.map(({ key, label }) => [key, label])).toEqual([
      ['unset', '2 rows to set'],
      ['clash', '1 name clashing'],
    ])
  })
})
