import { useVueFlow } from '@vue-flow/core'
import { ref, shallowRef, watch } from 'vue'
import {
  FLOW_IDS,
  GHOST_MODULE_FILENAME,
  GHOST_NODE_TYPE,
  MAIN_NODE_TYPE,
  NUM_GHOST_HANDLES_LEFT_RIGHT,
  NUM_GHOST_HANDLES_TOP_BOT
} from '../utils/constants'
import { attachNewNodeToFrame, getId as getNextNodeId } from '../utils/nodes'
import { buildInstance } from '../services/import/buildWorkflow'
import { buildGhostHandles } from '../utils/handles'
import { useLibraryStore } from '../stores/libraryStore'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { seedInstance, seedRefFor } from '../utils/parameters/seed'
import { NO_PARAMETER_SET } from '../utils/parameters/sets'
import { extractGlobalConstants } from '../utils/variables'
import { variableNamesOf } from '../services/annotations/nodeData'
import { reconcileAnnotatedPorts } from '../services/annotations/ports'
import { getUniqueName } from '../utils/identifiers'

/**
 * The drag state, shared by every caller, as only one drag happens at a time.
 * @type {{draggedType: Ref<string|null>, isDragOver: Ref<boolean>, isDragging: Ref<boolean>}}
 */
const state = {
  /**
   * The type of the node being dragged.
   */
  draggedType: shallowRef(null),
  isDragOver: ref(false),
  isDragging: ref(false),
}

let isWatching = false

/**
 * The drag of a library module, shared by the library, the Bio view and every flow it can be dropped on. Holds no
 * component state, so any number of components can use it.
 *
 * @returns {{ draggedType: Ref, isDragOver: Ref<boolean>, isDragging: Ref<boolean>, onDragStart: Function,
 *   onDragOver: Function, onDragLeave: Function, endDrag: Function }}
 */
export function useLibraryDrag() {
  const { draggedType, isDragOver, isDragging } = state
  const store = useLibraryStore()

  // Text isn't selected while dragging. One watcher for every caller, as the state is shared.
  if (!isWatching) {
    isWatching = true
    watch(isDragging, (dragging) => {
      document.body.style.userSelect = dragging ? 'none' : ''
    })
  }

  function onDragStart(event, module) {
    if (event.dataTransfer) {
      event.dataTransfer.setData('application/vueflow', module.moduleRef)
      event.dataTransfer.effectAllowed = 'move'
    }

    draggedType.value = module
    isDragging.value = true
    if (module?.mathRef) store.ensureModuleAnnotations(module.mathRef).catch(() => {})

    document.addEventListener('drop', endDrag)
  }

  /**
   * Handles the drag over event.
   *
   * @param {DragEvent} event
   */
  function onDragOver(event) {
    event.preventDefault()

    if (draggedType.value) {
      isDragOver.value = true

      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'move'
      }
    }
  }

  function onDragLeave() {
    isDragOver.value = false
  }

  /** Ends the drag: nothing is carried any more. A drop on the document ends it by itself. */
  function endDrag() {
    isDragging.value = false
    isDragOver.value = false
    draggedType.value = null
    document.removeEventListener('drop', endDrag)
  }

  return { draggedType, isDragOver, isDragging, onDragStart, onDragOver, onDragLeave, endDrag }
}

/**
 * Builds instance nodes of library modules and adds them to a flow, as a drop of a dragged module does.
 *
 * @param {Set<string>} pendingHistoryNodes - Gets the id of each node added, for the caller's history to record.
 * @param {string} [flowId=FLOW_IDS.MAIN]
 */
export function useInstanceDrop(pendingHistoryNodes, flowId = FLOW_IDS.MAIN) {
  const { draggedType } = state

  // A dropped node joins the layout frame of the workspace's nodes, whichever flow it is dropped on. Asked for
  // first, as the last flow useVueFlow is given becomes the component's own.
  const { getNodes: getWorkspaceNodes } = useVueFlow(FLOW_IDS.MAIN)
  const { addNodes, getNodes, onNodesInitialized, screenToFlowCoordinate, updateNode } = useVueFlow(flowId)
  const store = useLibraryStore()
  const defaultParameters = useDefaultParametersStore()

  const isGhostSetupOpen = ref(false)
  const pendingGhostNodeId = ref(null)

  /**
   * Gives a new node's ports one side-car port per complete annotation of its math.
   *
   * @param {Object} data - The node's data.
   * @param {Object} sidecar - From parseSidecar.
   * @returns {Array<Object>} The ports.
   */
  function buildSidecarPorts(data, sidecar) {
    const variables = variableNamesOf(data)
    return reconcileAnnotatedPorts(data.ports ?? [], sidecar, { mathRef: data.mathRef, variables }).ports
  }

  /**
   * Builds a new instance node, ready to add to the flow, seeded with its parameters and the ports its annotations
   * give. Nothing is added or recorded, nor are its global constants assigned (see createInstanceNode).
   *
   * @param {string} nodeId - One no node of the flow has (see getNextNodeId).
   * @param {object} moduleData - As for createInstanceNode.
   * @param {{x: number, y: number}} position - Its top-left.
   * @param {Array<Object>} [handles=[]]
   * @param {Object} [extraData={}] - More node data, e.g. its bioView; a name here replaces the one it is given.
   * @returns {{ node: Object, nodeType: string }}
   */
  function buildInstanceNode(nodeId, moduleData, position, handles = [], extraData = {}) {
    const existingNames = new Set(getNodes.value.map((n) => n.data.name))
    const instanceName = moduleData.moduleRef.includes(":") ? moduleData.moduleRef.split(":")[0] : moduleData.moduleRef
    const finalName = extraData.name ?? getUniqueName(instanceName, existingNames)

    const allHandles = [...handles, ...buildGhostHandles(NUM_GHOST_HANDLES_TOP_BOT, NUM_GHOST_HANDLES_LEFT_RIGHT)]

    const componentFile = moduleData.mathRef.split(":")[0]
    const nodeType = componentFile === GHOST_MODULE_FILENAME ? GHOST_NODE_TYPE : MAIN_NODE_TYPE

    const mathAnalysis = store.getMathAnalysis(moduleData.mathRef)
    const mathDefaults = store.getMathDefaults(moduleData.mathRef)
    const newNode = buildInstance(nodeId, finalName, nodeType, moduleData, allHandles, position, mathAnalysis, mathDefaults)
    Object.assign(newNode.data, extraData)
    const seedRef = seedRefFor(moduleData, moduleData.parameterisation)
    seedInstance(newNode, seedRef && defaultParameters.getSet(moduleData.mathRef, seedRef))
    if (moduleData.parameterisation === NO_PARAMETER_SET && flowId === FLOW_IDS.MAIN && nodeType === MAIN_NODE_TYPE) {
      const set = defaultParameters.addInstanceSet(moduleData.mathRef, nodeId, finalName, newNode.data.variables)
      newNode.data.parameterisation = set.ref
    }

    const hasSidecar = store.getModuleAnnotations(moduleData.mathRef) !== null
    const sidecar = hasSidecar ? store.getParsedModuleAnnotations(moduleData.mathRef) : null
    if (sidecar) newNode.data.ports = buildSidecarPorts(newNode.data, sidecar)
    else if (hasSidecar) {
      store.ensureModuleAnnotations(moduleData.mathRef).then((parsed) => {
        if (parsed) updateNode(nodeId, (node) => ({ data: { ...node.data, ports: buildSidecarPorts(node.data, parsed) } }))
      })
    }
    return { node: newNode, nodeType }
  }

  /**
   * Creates a new instance node at the given position and adds it to the flow.
   * Returns the new node's id and type so the caller can handle any
   * post-creation logic (e.g. opening the ghost setup dialog).
   *
   * @param {object} moduleData - The module descriptor (ports, mathRef, variables); its `parameterisation`, else its
   *   `defaultParameterisation`, names the parameter set the instance is seeded with. A workspace instance dropped
   *   with NO_PARAMETER_SET makes a new set of its math's values, named as the instance (see addInstanceSet).
   * @param {{x: number, y: number}} position - Flow coordinates to place the node.
   * @param {Array<Object>} [handles=[]]
   * @param {Object} [extraData={}] - More node data, e.g. its bioView, so the add carries it; a name here replaces
   *   the one it would be given.
   * @param {Object} [options]
   * @param {boolean} [options.centre=true] - Treat position as where the node's centre goes, as for a
   *   drop at the mouse; otherwise it is the node's top-left.
   * @returns {{ nodeId: string, nodeType: string }}
   */
  function createInstanceNode(moduleData, position, handles = [], extraData = {}, { centre = true } = {}) {
    const nodeId = getNextNodeId(getNodes.value.map((n) => n.id))
    pendingHistoryNodes.add(nodeId)

    const { node: newNode, nodeType } = buildInstanceNode(nodeId, moduleData, position, handles, extraData)

    const globalConstants = extractGlobalConstants(newNode.data.variables)
    
    for (const g of globalConstants) {
      store.assignGlobalConstant(g.name, g.value, g.units, g.data_reference)
    }

    /**
     * Align node position after drop, so it's centered to the mouse.
     * We can hook into events even in a callback, and we can remove the event listener after it's been called.
     */
    const { off } = onNodesInitialized(() => {
      if (!centre) return off()
      updateNode(nodeId, (node) => {
        const centredPosition = {
          x: node.position.x - node.dimensions.width / 2,
          y: node.position.y - node.dimensions.height / 2,
        }

        const existingNode = getWorkspaceNodes.value.find((n) => n.data?.layoutFrame)
        const frameData = existingNode
          ? attachNewNodeToFrame(centredPosition, existingNode.data)
          : null

        return {
          position: centredPosition,
          data: frameData ? { ...node.data, ...frameData } : node.data,
        }
      })

      off()
    })

    addNodes(newNode)

    return { nodeId, nodeType }
  }

  /**
   * Handles the drop event.
   *
   * @param {DragEvent} event
   */
  function onDrop(event) {
    const moduleData = draggedType.value
    if (!moduleData) return

    const position = screenToFlowCoordinate({
      x: event.clientX,
      y: event.clientY,
    })

    const { nodeId, nodeType } = createInstanceNode(moduleData, position)

    if (nodeType === GHOST_NODE_TYPE) {
      pendingGhostNodeId.value = nodeId
      isGhostSetupOpen.value = true
    }
  }

  return {
    isGhostSetupOpen,
    pendingGhostNodeId,
    onDrop,
    buildInstanceNode,
    createInstanceNode,
  }
}