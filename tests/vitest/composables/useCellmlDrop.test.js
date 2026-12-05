import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useCellmlDrop } from '../../../src/composables/useCellmlDrop.js'
import { importOmexFile } from '../../../src/services/import/omex'
import { parseCellMLConnections } from '../../../src/services/import/parseCellmlConnections'
import { prepareCellmlImport, prepareCellmlImports, resolveCellmlImports } from '../../../src/services/import/prepareCellml'
import { loadParametersFromCellML } from '../../../src/utils/cellml/parameters'
import { readFileAsText } from '../../../src/utils/misc'
import { notify } from '../../../src/utils/notify'

const nodes = ref([])
const edges = ref([])
const toIds = (ids) => (Array.isArray(ids) ? ids : [ids])
const addNodes = vi.fn((added) => nodes.value.push(...toIds(added)))
const addEdges = vi.fn((added) => edges.value.push(...toIds(added)))

vi.mock('@vue-flow/core', async (importOriginal) => ({
  ...(await importOriginal()),
  useVueFlow: () => ({
    nodes,
    edges,
    addNodes,
    addEdges,
    toObject: () => ({
      nodes: JSON.parse(JSON.stringify(nodes.value)),
      edges: JSON.parse(JSON.stringify(edges.value)),
    }),
  }),
}))

vi.mock('../../../src/utils/notify', () => ({
  notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('../../../src/services/import/parseCellmlConnections', () => ({ parseCellMLConnections: vi.fn() }))
vi.mock('../../../src/services/import/omex', () => ({ importOmexFile: vi.fn() }))
vi.mock('../../../src/services/import/prepareCellml', () => ({
  prepareCellmlImport: vi.fn((content) => content),
  prepareCellmlImports: vi.fn((files) => files.map((file) => file.content)),
  resolveCellmlImports: vi.fn(async (files) => files.map((file) => file.content)),
}))
vi.mock('../../../src/services/libcellml/libcellmlClient', () => import('../helpers/inlineLibcellmlClient.js'))
vi.mock('../../../src/utils/cellml/parameters', () => ({ loadParametersFromCellML: vi.fn(() => ({ params: true })) }))
vi.mock('../../../src/utils/misc', () => ({ readFileAsText: vi.fn() }))

const createNode = (id, x = 0) => ({ id, position: { x, y: 5 }, data: { name: id } })

const makeEvent = ({ files, types } = {}) => ({
  preventDefault: vi.fn(),
  dataTransfer: { files, types, dropEffect: 'none' },
})

describe('useCellmlDrop', () => {
  let deps, drop

  beforeEach(() => {
    vi.clearAllMocks()
    nodes.value = []
    edges.value = []
    parseCellMLConnections.mockReturnValue({ edges: [{ id: 'conn' }] })
    deps = {
      // Mirrors the view: registers the file's modules and reports the result.
      loadCellMLData: vi.fn(async () => ({ ok: true, moduleCount: 1, unitsCount: 0 })),
      // Mirrors useLoadFromCellML: clears the workspace and adds the new graph, or adds it beside what is there.
      loadFromCellML: vi.fn(async (payload, key, parameters, { clear = true } = {}) => {
        const added = [createNode('n1', 10), createNode('new-only', 20)]
        const addedEdge = { id: 'fresh-edge', source: 'n1', target: 'new-only', data: { waypoints: [{ x: 15, y: 5 }] } }
        if (clear) {
          nodes.value = added
          edges.value = [addedEdge]
        } else {
          nodes.value = [...nodes.value, ...added]
          edges.value = [...edges.value, addedEdge]
        }
        return true
      }),
      rebuildNodeEdgeIndex: vi.fn(),
      confirm: vi.fn(),
      processImportedOmexArchive: vi.fn(),
      onDragOverModule: vi.fn(),
      onDropModule: vi.fn(),
    }
    drop = useCellmlDrop(deps)
  })

  it('waits for the built-in library before loading, so its modules and units land first', async () => {
    let markReady
    const loading = useCellmlDrop({ ...deps, libraryReady: new Promise((resolve) => (markReady = resolve)) })
      .loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])
    await new Promise((resolve) => setTimeout(resolve))
    expect(deps.loadCellMLData).not.toHaveBeenCalled()

    markReady()
    await loading
    expect(deps.loadCellMLData).toHaveBeenCalledTimes(1)
  })

  describe('loadCellMLFiles, single file with connections', () => {
    it('loads into an empty workspace without asking, then rebuilds the edge index', async () => {
      const results = await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(deps.confirm).not.toHaveBeenCalled()
      expect(parseCellMLConnections).toHaveBeenCalledWith('<model/>', 'm.cellml')
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<model/>', 'm.cellml', { notify: false })
      expect(loadParametersFromCellML).toHaveBeenCalledWith('<model/>')
      expect(deps.loadFromCellML).toHaveBeenCalledWith({ edges: [{ id: 'conn' }] }, 'm.cellml', { params: true }, {
        clear: true,
      })
      expect(deps.rebuildNodeEdgeIndex).toHaveBeenCalledTimes(1)
      expect(results).toEqual([{ ok: true, moduleCount: 1, unitsCount: 0 }])
      expect(nodes.value.map((n) => n.id)).toEqual(['n1', 'new-only'])
    })

    it('reads the prepared CellML in every step, preparing it once', async () => {
      prepareCellmlImport.mockReturnValueOnce('<hoisted/>')

      await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(prepareCellmlImport).toHaveBeenCalledTimes(1)
      expect(prepareCellmlImport).toHaveBeenCalledWith('<model/>', 'm.cellml')
      expect(parseCellMLConnections).toHaveBeenCalledWith('<hoisted/>', 'm.cellml')
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<hoisted/>', 'm.cellml', { notify: false })
      expect(loadParametersFromCellML).toHaveBeenCalledWith('<hoisted/>')
    })

    it('waits for the graph to load before rebuilding the edge index', async () => {
      const order = []
      deps.loadFromCellML.mockImplementation(async () => {
        await Promise.resolve()
        order.push('loaded')
      })
      deps.rebuildNodeEdgeIndex.mockImplementation(() => order.push('rebuilt'))

      await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(order).toEqual(['loaded', 'rebuilt'])
    })

    it('waits for the graph to load before moving the earlier nodes aside on Add to Workspace', async () => {
      nodes.value = [createNode('old')]
      deps.confirm.mockResolvedValue(false)
      deps.loadFromCellML.mockImplementation(async () => {
        await Promise.resolve()
        nodes.value = [...nodes.value, createNode('n1')]
        return true
      })

      await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(nodes.value.map((n) => [n.id, n.position.x])).toEqual([
        ['old', 1500],
        ['n1', 0],
      ])
    })

    it('reads a browser File through readFileAsText', async () => {
      readFileAsText.mockResolvedValue('<from-file/>')
      const file = new File(['ignored'], 'f.cellml')

      await drop.loadCellMLFiles([file])

      expect(readFileAsText).toHaveBeenCalledWith(file)
      expect(parseCellMLConnections).toHaveBeenCalledWith('<from-file/>', 'f.cellml')
    })

    it('replaces the workspace when Overwrite is chosen (nothing restored)', async () => {
      nodes.value = [createNode('a', 1), createNode('old', 2)]
      edges.value = [{ id: 'old-edge', source: 'a', target: 'old' }]
      deps.confirm.mockResolvedValue(true)

      await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(deps.confirm).toHaveBeenCalledWith(
        expect.objectContaining({ header: 'Workspace Not Empty', acceptLabel: 'Overwrite', rejectLabel: 'Add to Workspace' })
      )
      expect(deps.loadFromCellML).toHaveBeenCalledTimes(1)
      expect(addNodes).not.toHaveBeenCalled()
      expect(addEdges).not.toHaveBeenCalled()
      expect(deps.loadFromCellML.mock.calls[0][3]).toEqual({ clear: true })
      expect(nodes.value.map((n) => n.id)).toEqual(['n1', 'new-only'])
      expect(deps.rebuildNodeEdgeIndex).toHaveBeenCalledTimes(1)
    })

    it('leaves the workspace as it was on Add to Workspace when the file has no modules to place', async () => {
      nodes.value = [createNode('a', 100)]
      deps.confirm.mockResolvedValue(false)
      deps.loadFromCellML.mockResolvedValue(false)

      const results = await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(nodes.value.map((n) => n.id)).toEqual(['a'])
      expect(addNodes).not.toHaveBeenCalled()
      expect(addEdges).not.toHaveBeenCalled()
      expect(results).toEqual([{ ok: true, moduleCount: 1, unitsCount: 0 }])
    })

    it('adds the new graph beside the workspace on Add to Workspace, without clearing it', async () => {
      nodes.value = [createNode('a', 100), createNode('old', 200)]
      edges.value = [{ id: 'old-edge', source: 'a', target: 'old' }]
      deps.confirm.mockResolvedValue(false)

      const results = await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      // Clearing would reset the workspace's settings, constants and Bio pieces, which a snapshot of the nodes
      // and edges cannot bring back.
      expect(deps.loadFromCellML).toHaveBeenCalledTimes(1)
      expect(deps.loadFromCellML.mock.calls[0][3]).toEqual({ clear: false })
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<model/>', 'm.cellml', { notify: false })
      expect(nodes.value.map((n) => n.id)).toEqual(['a', 'old', 'n1', 'new-only'])
      expect(edges.value.map((e) => e.id)).toEqual(['old-edge', 'fresh-edge'])
      expect(deps.rebuildNodeEdgeIndex).toHaveBeenCalledTimes(1)
      expect(results).toEqual([{ ok: true, moduleCount: 1, unitsCount: 0 }])
    })

    it('moves the earlier nodes 1500 right, clear of the new graph, which stays where it was laid out', async () => {
      nodes.value = [createNode('a', 100), createNode('old', 200)]
      deps.confirm.mockResolvedValue(false)

      await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(nodes.value.map((n) => [n.id, n.position])).toEqual([
        ['a', { x: 1600, y: 5 }],
        ['old', { x: 1700, y: 5 }],
        ['n1', { x: 10, y: 5 }],
        ['new-only', { x: 20, y: 5 }],
      ])
    })

    it('moves the earlier edge routes with their nodes and leaves the new ones alone', async () => {
      nodes.value = [createNode('a', 100), createNode('old', 200)]
      edges.value = [{ id: 'old-edge', source: 'a', target: 'old', data: { couplings: [], waypoints: [{ x: 150, y: 40 }] } }]
      deps.confirm.mockResolvedValue(false)

      await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(edges.value.map((e) => e.data)).toEqual([
        { couplings: [], waypoints: [{ x: 1650, y: 40 }] },
        { waypoints: [{ x: 15, y: 5 }] },
      ])
    })

    it('keeps the earlier nodes and edges themselves, with their ids and other fields', async () => {
      nodes.value = [{ ...createNode('old'), type: 'module' }]
      edges.value = [{ id: 'e', source: 'old', target: 'old', sourceHandle: 'h1', targetHandle: 'h2' }]
      const [earlierNode] = nodes.value
      const [earlierEdge] = edges.value
      deps.confirm.mockResolvedValue(false)

      await drop.loadCellMLFiles([{ name: 'm.cellml', content: '<model/>' }])

      expect(nodes.value[0]).toBe(earlierNode)
      expect(earlierNode).toMatchObject({ id: 'old', type: 'module', data: { name: 'old' } })
      expect(edges.value[0]).toBe(earlierEdge)
      expect(earlierEdge).toMatchObject({ id: 'e', sourceHandle: 'h1', targetHandle: 'h2' })
      expect(addNodes).not.toHaveBeenCalled()
      expect(addEdges).not.toHaveBeenCalled()
    })

    it('tells the user and loads nothing when the dropped file cannot be read', async () => {
      readFileAsText.mockRejectedValue(new Error('unreadable'))

      const results = await drop.loadCellMLFiles([new File(['ignored'], 'f.cellml')])

      expect(results).toEqual([{ ok: false, moduleCount: 0, unitsCount: 0 }])
      expect(notify.error).toHaveBeenCalledWith(expect.objectContaining({ title: 'Import Failed' }))
      expect(deps.loadCellMLData).not.toHaveBeenCalled()
    })
  })

  describe('loadCellMLFiles, a file name a CellML export could not write', () => {
    const PROBLEM = `R&D.cellml can't be imported: CellML exports can't write a file name with &, < or ". Rename it and import it again.`

    it('refuses a single file, saying why, and loads nothing', async () => {
      const results = await drop.loadCellMLFiles([{ name: 'R&D.cellml', content: '<model/>' }])

      expect(results).toEqual([{ ok: false, moduleCount: 0, unitsCount: 0 }])
      expect(notify.error).toHaveBeenCalledWith({ title: 'Import Failed', message: PROBLEM })
      expect(deps.loadCellMLData).not.toHaveBeenCalled()
      expect(deps.loadFromCellML).not.toHaveBeenCalled()
    })

    it('leaves it out of several, saying why, and counts it as failed', async () => {
      const results = await drop.loadCellMLFiles([
        { name: 'ok.cellml', content: '<ok/>' },
        { name: 'R&D.cellml', content: '<bad/>' },
      ])

      expect(deps.loadCellMLData).toHaveBeenCalledTimes(1)
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<ok/>', 'ok.cellml', { notify: false })
      expect(results.map((result) => result.ok)).toEqual([true, false])
      expect(notify.warning).toHaveBeenCalledWith({ title: 'Files Left Out', message: PROBLEM })
    })
  })

  describe('loadCellMLFiles, no connections', () => {
    beforeEach(() => {
      parseCellMLConnections.mockReturnValue({ edges: [] })
    })

    it('registers modules with the default notifications and never asks or builds a graph', async () => {
      nodes.value = [createNode('a')]

      const results = await drop.loadCellMLFiles([{ name: 'lib.cellml', content: '<lib/>' }])

      expect(deps.confirm).not.toHaveBeenCalled()
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<lib/>', 'lib.cellml')
      expect(deps.loadFromCellML).not.toHaveBeenCalled()
      expect(deps.rebuildNodeEdgeIndex).not.toHaveBeenCalled()
      expect(results).toEqual([{ ok: true, moduleCount: 1, unitsCount: 0 }])
    })

    it('returns a failed result when registration throws', async () => {
      deps.loadCellMLData.mockRejectedValue(new Error('boom'))

      const results = await drop.loadCellMLFiles([{ name: 'lib.cellml', content: '<lib/>' }])

      expect(results).toEqual([{ ok: false, moduleCount: 0, unitsCount: 0 }])
    })
  })

  describe('loadCellMLFiles, multiple files', () => {
    const entries = [
      { name: 'a.cellml', content: '<a/>' },
      { name: 'b.cellml', content: '<b/>' },
    ]

    it('registers each file silently without connection parsing and reports units in a success summary', async () => {
      deps.loadCellMLData.mockResolvedValue({ ok: true, moduleCount: 2, unitsCount: 3 })

      const results = await drop.loadCellMLFiles(entries)

      expect(parseCellMLConnections).not.toHaveBeenCalled()
      expect(deps.confirm).not.toHaveBeenCalled()
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<a/>', 'a.cellml', { notify: false })
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<b/>', 'b.cellml', { notify: false })
      expect(results).toHaveLength(2)
      expect(notify.success).toHaveBeenCalledWith({
        title: 'CellML Files Loaded',
        message: 'Loaded 4 modules and 6 units from 2 files.',
      })
    })

    it('prepares the files together, so the batch gets one notice of each kind, and registers the prepared CellML', async () => {
      prepareCellmlImports.mockReturnValueOnce(['<a hoisted="true"/>', '<b hoisted="true"/>'])

      await drop.loadCellMLFiles(entries)

      expect(prepareCellmlImports).toHaveBeenCalledTimes(1)
      expect(prepareCellmlImports).toHaveBeenCalledWith(entries)
      expect(prepareCellmlImport).not.toHaveBeenCalled()
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<a hoisted="true"/>', 'a.cellml', { notify: false })
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<b hoisted="true"/>', 'b.cellml', { notify: false })
    })

    it('fails only the file that cannot be read', async () => {
      readFileAsText.mockRejectedValueOnce(new Error('unreadable'))
      const file = new File(['<a/>'], 'a.cellml')

      const results = await drop.loadCellMLFiles([file, entries[1]])

      expect(deps.loadCellMLData).toHaveBeenCalledTimes(1)
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<b/>', 'b.cellml', { notify: false })
      expect(results).toEqual([{ ok: false, moduleCount: 0, unitsCount: 0 }, { ok: true, moduleCount: 1, unitsCount: 0 }])
    })

    it('omits the module count when results carry no moduleCount (loadCellMLData returns componentCount)', async () => {
      deps.loadCellMLData.mockResolvedValue({ ok: true, componentCount: 2, unitsCount: 1 })

      await drop.loadCellMLFiles(entries)

      expect(notify.success).toHaveBeenCalledWith({
        title: 'CellML Files Loaded',
        message: 'Loaded 2 units from 2 files.',
      })
    })

    it('warns with a partial summary when some files fail', async () => {
      deps.loadCellMLData
        .mockResolvedValueOnce({ ok: true, moduleCount: 1, unitsCount: 0 })
        .mockResolvedValueOnce({ ok: false, moduleCount: 0, unitsCount: 0 })

      await drop.loadCellMLFiles(entries)

      expect(notify.warning).toHaveBeenCalledWith({
        title: 'Partial Import',
        message: 'Loaded 1 module from 1 file. 1 file failed.',
      })
      expect(notify.success).not.toHaveBeenCalled()
    })

    it('uses the singular for a single unit', async () => {
      deps.loadCellMLData
        .mockResolvedValueOnce({ ok: true, moduleCount: 0, unitsCount: 1 })
        .mockResolvedValueOnce({ ok: false, moduleCount: 0, unitsCount: 0 })

      await drop.loadCellMLFiles(entries)

      expect(notify.warning).toHaveBeenCalledWith({
        title: 'Partial Import',
        message: 'Loaded 1 unit from 1 file. 1 file failed.',
      })
    })

    it('errors when every file fails', async () => {
      deps.loadCellMLData.mockResolvedValue({ ok: false, moduleCount: 0, unitsCount: 0 })

      await drop.loadCellMLFiles(entries)

      expect(notify.error).toHaveBeenCalledWith({ title: 'Import Failed', message: 'Failed to load all 2 files.' })
    })

    it('counts a file that throws while reading as failed', async () => {
      readFileAsText.mockRejectedValue(new Error('read'))
      const file = new File(['x'], 'bad.cellml')

      const results = await drop.loadCellMLFiles([file, entries[0]])

      expect(results[0]).toEqual({ ok: false, moduleCount: 0, unitsCount: 0 })
      expect(notify.warning).toHaveBeenCalledWith(expect.objectContaining({ title: 'Partial Import' }))
    })
  })

  describe('onDragOver', () => {
    it('accepts OS file drags with a copy effect and does not delegate', () => {
      const event = makeEvent({ types: ['Files'] })

      drop.onDragOver(event)

      expect(event.preventDefault).toHaveBeenCalled()
      expect(event.dataTransfer.dropEffect).toBe('copy')
      expect(deps.onDragOverModule).not.toHaveBeenCalled()
    })

    it('delegates internal module drags without preventing default itself', () => {
      const event = makeEvent({ types: ['application/x-module'] })

      drop.onDragOver(event)

      expect(deps.onDragOverModule).toHaveBeenCalledWith(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect(event.dataTransfer.dropEffect).toBe('none')
    })

    it('delegates when there is no dataTransfer', () => {
      const event = { preventDefault: vi.fn() }

      drop.onDragOver(event)

      expect(deps.onDragOverModule).toHaveBeenCalledWith(event)
    })

    it('shows the file drag-over cue for OS file drags only', () => {
      drop.onDragOver(makeEvent({ types: ['application/x-module'] }))
      expect(drop.isFileDragOver.value).toBe(false)

      drop.onDragOver(makeEvent({ types: ['Files'] }))
      expect(drop.isFileDragOver.value).toBe(true)
    })
  })

  describe('onFileDragLeave', () => {
    const area = { contains: (target) => target === 'child' }

    beforeEach(() => drop.onDragOver(makeEvent({ types: ['Files'] })))

    it('keeps the cue while the drag moves between children of the drop area', () => {
      drop.onFileDragLeave({ currentTarget: area, relatedTarget: 'child' })

      expect(drop.isFileDragOver.value).toBe(true)
    })

    it('clears the cue when the drag leaves the drop area or the window', () => {
      drop.onFileDragLeave({ currentTarget: area, relatedTarget: 'sidebar' })
      expect(drop.isFileDragOver.value).toBe(false)

      drop.onDragOver(makeEvent({ types: ['Files'] }))
      drop.onFileDragLeave({ currentTarget: area, relatedTarget: null })
      expect(drop.isFileDragOver.value).toBe(false)
    })
  })

  describe('onDrop', () => {
    const file = (name) => new File(['x'], name)

    it('delegates to the module drop handler when no files are dropped', async () => {
      const event = makeEvent({ files: [] })

      await drop.onDrop(event)

      expect(deps.onDropModule).toHaveBeenCalledWith(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
    })

    it('warns about unsupported file types and loads nothing', async () => {
      const event = makeEvent({ files: [file('notes.txt')] })

      await drop.onDrop(event)

      expect(event.preventDefault).toHaveBeenCalled()
      expect(notify.warning).toHaveBeenCalledWith({
        title: 'Unsupported File Type',
        message: 'Only .cellml and .omex files, or folders and zips holding them, can be dropped onto the workspace.',
      })
      expect(deps.loadCellMLData).not.toHaveBeenCalled()
      expect(deps.onDropModule).not.toHaveBeenCalled()
    })

    it('walks a dropped folder and resolves imports by the paths inside it', async () => {
      const fileEntry = (name) => ({ name, isFile: true, isDirectory: false, file: (resolve) => resolve(file(name)) })
      const dirEntry = (name, children) => {
        const queue = [children]
        return { name, isFile: false, isDirectory: true, createReader: () => ({ readEntries: (resolve) => resolve(queue.shift() ?? []) }) }
      }
      const folder = dirEntry('CellML', [dirEntry('math', [fileEntry('NCX.cellml')]), dirEntry('units', [fileEntry('u.cellml')])])
      readFileAsText.mockResolvedValue('<model/>')
      const event = makeEvent({ files: [file('CellML')] })
      event.dataTransfer.items = [{ webkitGetAsEntry: () => folder }]

      await drop.onDrop(event)

      expect(resolveCellmlImports).toHaveBeenCalledWith([
        { name: 'NCX.cellml', path: 'CellML/math/NCX.cellml', content: '<model/>' },
        { name: 'u.cellml', path: 'CellML/units/u.cellml', content: '<model/>' },
      ])
      expect(deps.loadCellMLData).toHaveBeenCalledTimes(2)
      // Keyed in the folder's namespace, by name: the folders inside only resolve imports.
      expect(deps.loadCellMLData).toHaveBeenCalledWith('<model/>', 'CellML/NCX.cellml', { notify: false })
    })

    it('loads files in the namespaces the import plan gives, leaving out those it skips', async () => {
      readFileAsText.mockResolvedValue('<model/>')
      const planImport = vi.fn(async () => ({
        mapKey: (key) => key.replace(/^repo\//, 'cardiac_ap/'),
        isSkipped: (key) => key.startsWith('other/'),
        isReplaced: () => false,
      }))
      const planned = useCellmlDrop({ ...deps, planImport })

      const results = await planned.loadCellMLFiles([
        { name: 'a.cellml', path: 'repo/math/a.cellml', file: file('a.cellml') },
        { name: 'b.cellml', path: 'other/b.cellml', file: file('b.cellml') },
        { name: 'loose.cellml', file: file('loose.cellml') },
      ])

      expect(planImport).toHaveBeenCalledWith([
        { key: 'repo/a.cellml', cellml: '<model/>' },
        { key: 'other/b.cellml', cellml: '<model/>' },
        { key: 'loose.cellml', cellml: '<model/>' },
      ])
      expect(deps.loadCellMLData.mock.calls.map(([, key]) => key)).toEqual(['cardiac_ap/a.cellml', 'loose.cellml'])
      expect(results).toHaveLength(2)
    })

    it('loads one file of a name per namespace, warning about the others', async () => {
      readFileAsText.mockResolvedValue('<model/>')

      await drop.loadCellMLFiles([
        { name: 'm.cellml', path: 'repo/math/m.cellml', file: file('m.cellml') },
        { name: 'm.cellml', path: 'repo/old/m.cellml', file: file('m.cellml') },
        { name: 'm.cellml', path: 'other/m.cellml', file: file('m.cellml') },
      ])

      expect(deps.loadCellMLData.mock.calls.map(([, key]) => key)).toEqual(['repo/m.cellml', 'other/m.cellml'])
      expect(notify.warning).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Same-Named Files Left Out', message: expect.stringContaining('repo/old/m.cellml') })
      )
    })

    it('loads .cellml files case-insensitively and ignores other dropped files', async () => {
      readFileAsText.mockResolvedValue('<model/>')

      await drop.onDrop(makeEvent({ files: [file('M.CELLML'), file('readme.txt')] }))

      expect(deps.loadFromCellML).toHaveBeenCalledWith({ edges: [{ id: 'conn' }] }, 'M.CELLML', { params: true }, {
        clear: true,
      })
      expect(deps.loadCellMLData).toHaveBeenCalledTimes(1)
    })

    it('imports .omex files and notifies on success', async () => {
      const omex = file('archive.OMEX')
      omex.arrayBuffer = vi.fn(async () => 'buffer')
      importOmexFile.mockResolvedValue({ files: {} })

      await drop.onDrop(makeEvent({ files: [omex] }))

      expect(importOmexFile).toHaveBeenCalledWith('buffer')
      expect(deps.processImportedOmexArchive).toHaveBeenCalledWith('buffer', { files: {} }, 'archive.OMEX')
      expect(notify.success).toHaveBeenCalledWith({
        title: 'OMEX Import Complete',
        message: 'archive.OMEX imported successfully!',
      })
      expect(deps.loadCellMLData).not.toHaveBeenCalled()
    })

    it('reports a failing .omex and continues with the next one', async () => {
      const bad = file('bad.omex')
      bad.arrayBuffer = vi.fn(async () => 'bad-buffer')
      const good = file('good.omex')
      good.arrayBuffer = vi.fn(async () => 'good-buffer')
      importOmexFile.mockRejectedValueOnce(new Error('corrupt archive')).mockResolvedValueOnce({ files: {} })

      await drop.onDrop(makeEvent({ files: [bad, good] }))

      expect(notify.error).toHaveBeenCalledWith({ title: 'OMEX Import Failed', message: 'corrupt archive' })
      expect(deps.processImportedOmexArchive).toHaveBeenCalledTimes(1)
      expect(notify.success).toHaveBeenCalledWith({
        title: 'OMEX Import Complete',
        message: 'good.omex imported successfully!',
      })
    })

    it('loads .cellml files before importing .omex files', async () => {
      const order = []
      parseCellMLConnections.mockReturnValue({ edges: [] })
      deps.loadCellMLData.mockImplementation(async () => {
        order.push('cellml')
        return { ok: true, moduleCount: 1, unitsCount: 0 }
      })
      importOmexFile.mockImplementation(async () => {
        order.push('omex')
        return {}
      })
      readFileAsText.mockResolvedValue('<m/>')
      const omex = file('a.omex')
      omex.arrayBuffer = vi.fn(async () => 'b')

      await drop.onDrop(makeEvent({ files: [omex, file('a.cellml')] }))

      expect(order).toEqual(['cellml', 'omex'])
    })

    it('clears the file drag-over cue on drop', async () => {
      drop.onDragOver(makeEvent({ types: ['Files'] }))

      await drop.onDrop(makeEvent({ files: [file('notes.txt')] }))

      expect(drop.isFileDragOver.value).toBe(false)
    })
  })

  describe('loading indicator', () => {
    const file = (name) => new File(['x'], name)

    beforeEach(() => readFileAsText.mockResolvedValue('<model/>'))

    it('names a single dropped .cellml file while it loads, then clears', async () => {
      let seen
      deps.loadFromCellML.mockImplementation(async () => {
        seen = drop.dropLoadingMessage.value
      })

      await drop.onDrop(makeEvent({ files: [file('big.cellml')] }))

      expect(seen).toBe('Loading big.cellml...')
      expect(drop.dropLoadingMessage.value).toBe('')
    })

    it('counts several dropped .cellml files', async () => {
      let seen
      deps.loadCellMLData.mockImplementation(async () => {
        seen = drop.dropLoadingMessage.value
        return { ok: true, moduleCount: 1, unitsCount: 0 }
      })

      await drop.onDrop(makeEvent({ files: [file('a.cellml'), file('b.cellml')] }))

      expect(seen).toBe('Loading 2 CellML files...')
    })

    it('shows the indicator before the CellML is read and parsed', async () => {
      let seen
      readFileAsText.mockImplementation(async () => {
        seen = drop.dropLoadingMessage.value
        return '<model/>'
      })

      await drop.onDrop(makeEvent({ files: [file('big.cellml')] }))

      expect(seen).toBe('Loading big.cellml...')
    })

    it('names each .omex archive while it imports', async () => {
      const omex = file('arch.omex')
      omex.arrayBuffer = vi.fn(async () => 'buffer')
      let seen
      deps.processImportedOmexArchive.mockImplementation(async () => {
        seen = drop.dropLoadingMessage.value
      })

      await drop.onDrop(makeEvent({ files: [omex] }))

      expect(seen).toBe('Importing arch.omex...')
      expect(drop.dropLoadingMessage.value).toBe('')
    })

    it('hides the indicator while asking whether to overwrite, then shows it again', async () => {
      nodes.value = [createNode('existing')]
      let whileAsking, afterAsking
      deps.confirm.mockImplementation(async () => {
        whileAsking = drop.dropLoadingMessage.value
        return true
      })
      deps.loadFromCellML.mockImplementation(async () => {
        afterAsking = drop.dropLoadingMessage.value
      })

      await drop.onDrop(makeEvent({ files: [file('big.cellml')] }))

      expect(whileAsking).toBe('')
      expect(afterAsking).toBe('Loading big.cellml...')
    })

    it('clears the indicator and says why when the load throws', async () => {
      deps.loadFromCellML.mockRejectedValue(new Error('boom'))

      await drop.onDrop(makeEvent({ files: [file('big.cellml')] }))

      expect(drop.dropLoadingMessage.value).toBe('')
      expect(notify.error).toHaveBeenCalledTimes(1)
      expect(notify.error).toHaveBeenCalledWith({ title: 'Import Failed', message: 'boom' })
    })

    it('turns away another file drop while one is loading', async () => {
      let release
      deps.loadFromCellML.mockImplementation(() => new Promise((resolve) => (release = resolve)))
      const first = drop.onDrop(makeEvent({ files: [file('big.cellml')] }))
      await vi.waitFor(() => expect(release).toBeDefined())

      const second = makeEvent({ files: [file('other.cellml')] })
      await drop.onDrop(second)

      expect(second.preventDefault).toHaveBeenCalled()
      expect(notify.info).toHaveBeenCalledWith({
        title: 'Still Loading',
        message: 'Please wait for the current files to finish loading.',
      })
      expect(readFileAsText).toHaveBeenCalledTimes(1)

      release()
      await first
    })

    it('does not show the indicator for module drops or turned-away files', async () => {
      await drop.onDrop(makeEvent({ files: [] }))
      await drop.onDrop(makeEvent({ files: [file('notes.txt')] }))

      expect(drop.dropLoadingMessage.value).toBe('')
      expect(readFileAsText).not.toHaveBeenCalled()
    })
  })
})
