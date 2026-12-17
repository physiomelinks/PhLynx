import { ref } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { parseLayout } from 'cellml-text-editor'
import { useLibraryStore } from '../stores/libraryStore'
import { withoutOwner } from '../services/configOwnership'
import { checkMathSource } from '../services/moduleFormats'
import { separateNodeParameters } from '../services/workspaceMigrator'
import { FLOW_IDS } from '../utils/constants'
import { offsetEdgeData } from '../utils/edgeRoute'
import { getId as getNextEdgeId } from '../utils/edges'
import { getId as getNextNodeId } from '../utils/nodes'
import { detachReactivity } from '../utils/reactivity'
import { applyDriven, driveEdgesByAnnotations, mayDrive, writeNodePorts } from '../services/annotations/edgeCouplings'
import { nodeDataForCopy } from '../services/annotations/nodeData'
import { useCouplingContext } from '../services/annotations/couplingContext'
import { getUniqueName } from '../utils/identifiers'
import { isSame } from '../utils/misc'
import { reconcileNodePorts as reconcilePorts } from '../services/annotations/reconcileNodes'
import { parseSidecar } from '../services/annotations/sidecar'
import { findPasteClashes, globalsOf, keepBoth, replacedEntries, unitsOf } from '../services/clipboard/pasteClashes'
import { rowsFromMath } from '../services/math/rowsFromMath'

/**
 * Centre of the bounding box of the nodes' centres.
 *
 * @param {Object[]} nodes - Nodes with `position` and `dimensions`.
 * @returns {{ x: number, y: number }}
 */
const getBoundingCenter = (nodes) => {
  if (nodes.length === 0) return { x: 0, y: 0 }

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity

  nodes.forEach((n) => {
    const pos = {
      x: n.position.x + n.dimensions.width / 2,
      y: n.position.y + n.dimensions.height / 2,
    }
    if (pos.x < minX) minX = pos.x
    if (pos.y < minY) minY = pos.y
    if (pos.x > maxX) maxX = pos.x
    if (pos.y > maxY) maxY = pos.y
  })

  return {
    x: minX + (maxX - minX) / 2,
    y: minY + (maxY - minY) / 2,
  }
}

/**
 * Copy, paste and select-all for the workspace. Copy keeps the selection in memory and on the system
 * clipboard together with the modules and maths it needs, so paste also works in another window.
 *
 * @param {Object} options
 * @param {import('vue').Ref<{x: number, y: number}>} options.mousePosition - Mouse position in screen pixels.
 * @param {import('vue').ComputedRef<string[]>} options.allNodeNames - Names of the nodes on the workspace.
 * @param {Function} [options.choose] - From useConfirmDialog; asks what to do when a paste clashes with this library.
 *   Without it, a clashing paste keeps both.
 * @param {Function} [options.recordEdit] - From useNodeDataHistory; records Replace here as one undo step.
 * @param {string} [options.flowId=FLOW_IDS.MAIN]
 * @returns {{ copySelection: Function, pasteSelection: Function, selectAllNodes: Function }}
 */
export function useWorkspaceClipboard({
  mousePosition,
  allNodeNames,
  choose = null,
  recordEdit = ({ apply }) => apply(),
  flowId = FLOW_IDS.MAIN,
}) {
  const { addEdges, addNodes, edges, getSelectedEdges, getSelectedNodes, nodes, screenToFlowCoordinate } =
    useVueFlow(flowId)
  const libraryStore = useLibraryStore()
  const { getContext } = useCouplingContext()

  const clipboard = ref({ nodes: [], edges: [] })

  function selectAllNodes() {
    nodes.value.forEach((node) => {
      node.selected = true
    })
  }

  const copySelection = async () => {
    const nodes = getSelectedNodes.value
    const edges = getSelectedEdges.value

    if (nodes.length === 0) return

    const storeSnapshot = {}
    for (const node of nodes) {
      const { moduleRef, mathRef } = node.data
      if (!moduleRef || !mathRef) continue

      if (!libraryStore.availableMath.has(mathRef) || !libraryStore.availableModules.has(moduleRef)) continue
      const math = libraryStore.availableMath.get(mathRef)
      const module = libraryStore.availableModules.get(moduleRef)
      if (!math || !module) continue

      const key = `${moduleRef}::${mathRef}`
      if (storeSnapshot[key]) {
        continue
      }

      storeSnapshot[key] = {
        mathRef,
        math,
        layout: libraryStore.getMathLayout(mathRef),
        defaults: Array.from(libraryStore.getMathDefaults(mathRef)),
        annotations: libraryStore.getModuleAnnotations(mathRef),
        source: libraryStore.getMathSource(mathRef),
        moduleRef,
        module,
      }
    }

    const globals = globalsOf(nodes, libraryStore.getGlobalConstant)
    const payload = {
      nodes: detachReactivity(nodes),
      edges: detachReactivity(edges),
      storeSnapshot,
      globals,
      units: detachReactivity(
        unitsOf(
          Object.values(storeSnapshot).map((entry) => entry.math),
          Object.values(globals),
          libraryStore.unitDefinitions
        )
      ),
    }

    clipboard.value = payload

    try {
      await navigator.clipboard.writeText(JSON.stringify(payload))
    } catch (err) {
      console.warn('Clipboard write failed', err)
    }
  }

  /**
   * A math entry as one string, to tell whether the library still holds it.
   *
   * @param {Object|null} entry - From getMathEntry, or as Replace here writes it.
   * @returns {string}
   */
  const mathState = (entry) =>
    JSON.stringify(entry && [entry.math, [...entry.defaults], entry.layout, entry.source, entry.annotations ?? null])

  /**
   * Writes the clipboard's clashing math, side-cars, configs and global constants over this library's, as one undo
   * step, and rebuilds the rows and side-car ports of the instances here on that math.
   *
   * @param {Object} pasted - The clipboard.
   * @param {Array<Object>} clashes - From findPasteClashes.
   */
  async function replaceHere(pasted, clashes) {
    const { maths, modules } = replacedEntries(pasted.storeSnapshot, clashes)
    const after = new Map(
      maths.map((entry) => [
        entry.mathRef,
        {
          math: entry.math,
          defaults: new Map(entry.defaults ?? []),
          layout: entry.layout ? parseLayout(JSON.stringify(entry.layout)) : null,
          source: checkMathSource(entry.source),
          annotations: typeof entry.annotations === 'string' ? entry.annotations : null,
        },
      ])
    )
    const before = new Map([...after.keys()].map((mathRef) => [mathRef, libraryStore.getMathEntry(mathRef)]))
    const modulesAfter = modules.map((module) => withoutOwner(detachReactivity(module)))
    const modulesBefore = modulesAfter.map((module) => libraryStore.availableModules.get(module.moduleRef))
    const globals = clashes.filter((clash) => clash.kind === 'global').map((clash) => [clash.ref, pasted.globals[clash.ref]])

    const parsed = new Map(
      await Promise.all(
        [...after]
          .filter(([, entry]) => entry.annotations)
          .map(async ([mathRef, entry]) => [mathRef, await parseSidecar(entry.annotations, { mathRef, cellml: entry.math })])
      )
    )
    // A replaced math without a side-car clears its instances' annotated ports; other math leaves them be.
    const sidecarFor = (mathRef) => (after.has(mathRef) ? (parsed.get(mathRef) ?? null) : undefined)
    const nodeIds = nodes.value.filter((node) => after.has(node.data?.mathRef)).map((node) => node.id)
    const edgeIds = edges.value
      .filter((edge) => nodeIds.includes(edge.source) || nodeIds.includes(edge.target))
      .map((edge) => edge.id)

    await recordEdit({
      type: 'paste-replace',
      nodeIds,
      keys: ['variables', 'ports'],
      edgeIds,
      apply: () => {
        after.forEach((entry, mathRef) => libraryStore.restoreMathEntry(mathRef, entry))
        modulesAfter.forEach((module) => libraryStore.replaceModule(module))
        globals.forEach(([name, constant]) =>
          libraryStore.assignGlobalConstant(name, constant.value, constant.units, constant.data_reference ?? null, true)
        )
        const affected = nodes.value.filter((node) => nodeIds.includes(node.id))
        for (const node of affected) {
          const rows = rowsFromMath(libraryStore, node.data, node.data.mathRef)
          if (rows) node.data.variables = rows
          const names = new Set(node.data.variables.map((row) => row.name))
          node.data.ports = (node.data.ports ?? []).filter((port) => (port.variables ?? []).every((v) => names.has(v)))
        }
        const { ports, couplings } = reconcilePorts({ nodes: nodes.value, edges: edges.value, nodeIds, sidecarFor })
        writeNodePorts(affected, ports)
        edges.value.forEach((edge) => {
          if (couplings.has(edge.id)) edge.data = { ...edge.data, couplings: couplings.get(edge.id) }
        })
      },
      library: {
        isAt: (side) => {
          const maths = side === 'after' ? after : before
          const mods = side === 'after' ? modulesAfter : modulesBefore
          return (
            [...maths].every(([mathRef, entry]) => mathState(libraryStore.getMathEntry(mathRef)) === mathState(entry)) &&
            mods.every((module, i) => isSame(libraryStore.availableModules.get(modulesAfter[i].moduleRef), module))
          )
        },
        restore: (side) => {
          ;(side === 'after' ? after : before).forEach((entry, mathRef) => libraryStore.restoreMathEntry(mathRef, entry))
          ;(side === 'after' ? modulesAfter : modulesBefore).forEach((module) => libraryStore.replaceModule(module))
        },
      },
    })
  }

  /**
   * Settles what a paste brings that clashes with this library (see findPasteClashes): asks whether to replace this
   * library's with it or keep both, and makes the choice.
   *
   * @param {Object} pasted - The clipboard.
   * @returns {Promise<Object|null>} The clipboard to paste, on new names when both are kept; null when cancelled.
   */
  async function settleClashes(pasted) {
    const clashes = findPasteClashes(pasted, libraryStore)
    if (!clashes.length) return pasted
    const action = choose
      ? await choose({
          header: 'Paste differs from this workspace',
          message:
            'What you are pasting has math, annotations, configs, or global constants that differ from those here under ' +
            'the same names. Replace here gives every instance here the pasted ones. Keep both puts the pasted modules ' +
            "under new names and keeps this workspace's global constants.",
          severity: 'warning',
          issues: clashes.map((clash) => ({ key: `${clash.kind}:${clash.ref}`, message: clash.label })),
          acceptLabel: 'Replace here',
          extraLabel: 'Keep both',
        })
      : 'extra'
    if (action === 'reject') return null
    if (action === 'extra') return keepBoth(pasted, clashes, libraryStore)
    await replaceHere(pasted, clashes)
    return pasted
  }

  /**
   * Gives pasted nodes the side-car ports of their math's side-car here, and moves the pasted edges' couplings onto
   * them. Nodes on math without a side-car keep their ports.
   *
   * @param {Array<Object>} newNodes - Changed in place.
   * @param {Array<Object>} newEdges - Changed in place.
   */
  async function reconcilePastedPorts(newNodes, newEdges) {
    const mathRefs = [...new Set(newNodes.map((node) => node.data?.mathRef))].filter(
      (mathRef) => mathRef && libraryStore.getModuleAnnotations(mathRef) !== null
    )
    if (!mathRefs.length) return
    const parsed = new Map(
      await Promise.all(mathRefs.map(async (mathRef) => [mathRef, await libraryStore.ensureModuleAnnotations(mathRef)]))
    )
    const { ports, couplings } = reconcilePorts({
      nodes: [...nodes.value, ...newNodes],
      edges: [...edges.value, ...newEdges],
      nodeIds: newNodes.map((node) => node.id),
      sidecarFor: (mathRef) => parsed.get(mathRef) ?? undefined,
    })
    writeNodePorts(newNodes, ports)
    for (const edge of newEdges) {
      if ((ports.has(edge.source) || ports.has(edge.target)) && couplings.has(edge.id)) {
        edge.data = { ...edge.data, couplings: couplings.get(edge.id) }
      }
    }
  }

  /**
   * Makes pasted edges between placed nodes with annotated ports couple through them, or restores their manual
   * couplings where an end lost them (see driveEdgesByAnnotations).
   *
   * @param {Array<Object>} newNodes - Changed in place.
   * @param {Array<Object>} newEdges - Changed in place.
   */
  function drivePastedEdges(newNodes, newEdges) {
    if (!mayDrive(newNodes, newEdges)) return
    const all = [...nodes.value, ...newNodes]
    applyDriven(driveEdgesByAnnotations({ nodes: all, edges: newEdges, context: getContext(all) }), newNodes, newEdges)
  }

  /**
   * Pastes what was copied, selected, offset or at the mouse.
   *
   * @param {boolean} [atMouse=false]
   * @returns {Promise<Array<{id: string, from: Object}>>} Each copy's id and the node copied, as it was copied.
   */
  const pasteSelection = async (atMouse = false) => {
    let sourceClipboard = clipboard.value

    // Try reading from system clipboard (for cross-window paste)
    try {
      const text = await navigator.clipboard.readText()
      const parsed = JSON.parse(text)
      if (parsed?.nodes && parsed?.edges) {
        sourceClipboard = parsed
      }
    } catch (err) {
      // Ignore clipboard read errors
    }

    if (!sourceClipboard.nodes || sourceClipboard.nodes.length === 0) return []
    sourceClipboard = await settleClashes(sourceClipboard)
    if (!sourceClipboard) return []

    // Units this workspace lacks go in its generated units file; one it defines already keeps its definition.
    for (const [name, parts] of Object.entries(sourceClipboard.units ?? {})) {
      if (!libraryStore.availableUnitNames.has(name)) libraryStore.addGeneratedUnits({ name, parts })
    }

    // Nodes copied from an older version keep values in their math; they move into the rows here.
    const clipboardMath = Object.values(sourceClipboard.storeSnapshot ?? {}).map((entry) => [
      entry.mathRef,
      entry.math,
    ])
    const clipboardNodes = separateNodeParameters(sourceClipboard.nodes, clipboardMath).nodes

    if (sourceClipboard.storeSnapshot) {
      for (const entry of Object.values(sourceClipboard.storeSnapshot)) {
        if (!libraryStore.availableModules.has(entry.moduleRef)) {
          // The instance that made the config is in another workspace, so the pasted instance doesn't inherit it.
          libraryStore.addModule(withoutOwner(entry.module))
        }
        if (!libraryStore.availableMath.has(entry.mathRef)) {
          // Clipboard text can come from anywhere, so the layout and source are checked like saved ones.
          const layout = entry.layout ? parseLayout(JSON.stringify(entry.layout)) : null
          libraryStore.setMathSource(entry.mathRef, checkMathSource(entry.source))
          libraryStore.addMath(entry.mathRef, entry.math, true, layout)
          if (entry.defaults?.length) {
            libraryStore.setMathDefaults(entry.mathRef, new Map([...libraryStore.getMathDefaults(entry.mathRef), ...entry.defaults]))
          }
          if (typeof entry.annotations === 'string') libraryStore.setModuleAnnotations(entry.mathRef, entry.annotations)
        }
      }
    }

    // Constants this workspace lacks come with the nodes that read them; those it has stay as settled above.
    for (const [name, constant] of Object.entries(sourceClipboard.globals ?? {})) {
      libraryStore.assignGlobalConstant(name, constant.value, constant.units, constant.data_reference ?? null)
    }

    const newNodes = []
    const newEdges = []

    let dx = 50
    let dy = 50

    if (atMouse) {
      // Convert screen mouse pixels to graph coordinates (handling zoom/pan)
      const mouseFlowPos = screenToFlowCoordinate(mousePosition.value)
      const clipboardCenter = getBoundingCenter(sourceClipboard.nodes)

      // Calculate difference to move center -> mouse
      dx = mouseFlowPos.x - clipboardCenter.x
      dy = mouseFlowPos.y - clipboardCenter.y
    }

    const idMap = {}
    const nodeIdSet = nodes.value.map((n) => n.id)
    const edgeIdSet = edges.value.map((e) => e.id)

    const namesSet = new Set()
    allNodeNames.value.forEach((name) => namesSet.add(name))

    clipboardNodes.forEach((node) => {
      const newId = getNextNodeId(nodeIdSet)
      idMap[node.id] = newId
      nodeIdSet.push(newId)

      const finalName = getUniqueName(node.data.name, namesSet)
      namesSet.add(finalName)

      // Create the new node with offset position. A copy keeps its role and look, not its place (see nodeDataForCopy).
      newNodes.push({
        id: newId,
        type: node.type,
        data: {
          ...nodeDataForCopy(node.data),
          name: finalName,
        },
        position: {
          x: node.position.x + dx,
          y: node.position.y + dy,
        },
        // Reset selection state so we focus on the new copy.
        selected: true,
      })
    })

    sourceClipboard.edges.forEach((edge) => {
      const newSource = idMap[edge.source]
      const newTarget = idMap[edge.target]

      // If both endpoints exist in our new set, recreate the connection.
      if (newSource && newTarget) {
        const newEdgeId = getNextEdgeId(edgeIdSet)
        edgeIdSet.push(newEdgeId)

        newEdges.push({
          ...edge,
          id: newEdgeId,
          source: newSource,
          target: newTarget,
          // Its own copy, as pasting twice mustn't share data. Both ends moved by the paste offset, so the route
          // moves with them.
          data: offsetEdgeData(edge.data && detachReactivity(edge.data), dx, dy),
          selected: true,
        })
      }
    })

    await reconcilePastedPorts(newNodes, newEdges)
    drivePastedEdges(newNodes, newEdges)

    getSelectedNodes.value.forEach((n) => (n.selected = false))
    getSelectedEdges.value.forEach((e) => (e.selected = false))

    addNodes(newNodes)
    addEdges(newEdges)
    return newNodes.map((node, index) => ({ id: node.id, from: clipboardNodes[index] }))
  }

  return { copySelection, pasteSelection, selectAllNodes }
}
