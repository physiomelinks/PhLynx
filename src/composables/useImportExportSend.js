import { computed, h, markRaw, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import {
  ZIP_FILE_TYPES,
  OMEX_FILE_TYPES,
  IMPORT_KEYS,
  EXPORT_KEYS,
  SEND_KEYS,
  COMBINE_FORMATS,
} from '../utils/constants'

import CellMLIcon from '../components/icons/CellMLIcon.vue'
import CUFLynxIcon from '../components/icons/CUFLynxIcon.vue'
import OpenCORIcon from '../components/icons/OpenCORIcon.vue'
import CombineIcon from '../components/icons/CombineIcon.vue'

import { useSimulationSettingsStore } from '../stores/simulationSettingsStore'
import { useLibraryStore } from '../stores/libraryStore'
import { useInspectionModuleStore } from '../stores/inspectionModuleStore'
import { useSessionMetadataStore } from '../stores/sessionMetadataStore'
import { useOmexStore } from '../stores/omexStore'
import { useProtocolStore } from '../stores/protocolStore'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'

import { buildOpenCorUrl, createOmexDataFragment } from '../services/compress'
import { generateOmexArchive } from '../services/export/omex'
import { buildCaExport, findCaExportBlocker, findCaPortConflicts, generateExportZip } from '../services/export/ca'
import { findCellmlTarget, findModuleArrayWorkflow, workflowFiles } from '../services/export/cuflynxWorkflow'
import { zipModularModel } from '../services/export/modularCellml'
import { buildModularModelInBackground } from '../services/libcellml/modelBuilding'
import { resolvePlotConfig } from '../services/simulation/plotSelections'
import { checkScope, resolveScope, scopedModelInputs, summariseScopeReport } from '../services/simulation/scopedModel'
import { useConfirmDialog } from './useConfirmDialog'
import { notify } from '../utils/notify'
import { extractVoiAndParametersFromModelInBackground } from '../services/libcellml/modelQueries'
import { getFileHandle } from '../utils/save'
import { getImportConfig } from '../utils/import'
import { getModuleFormat } from '../services/moduleFormats'

// The name the CA export behind a CUFLynx archive's workflow is built under; only its units file carries it.
const CUFLYNX_CA_NAME = 'workflow'

/**
 * The mode a split button runs: the option chosen last, or the first while none is. An option is enabled unless it
 * says `disabled`.
 *
 * @param {import('vue').Ref<Array<Object>>} options
 * @param {import('vue').Ref<string>} key - The chosen option's key.
 * @returns {{ mode: import('vue').ComputedRef<Object|null>, isDisabled: import('vue').ComputedRef<boolean> }}
 */
function useModeMenu(options, key) {
  const mode = computed(() => options.value.find((option) => option.key === key.value) ?? options.value[0] ?? null)
  const isDisabled = computed(() => !mode.value || !!mode.value.disabled)
  return { mode, isDisabled }
}

export function useImportExportSend({
  nodes,
  edges,
  importDialogVisible,
  exportDialogVisible,
  currentImportConfig,
  onExportConfirm,
  hasModelChanged,
  snapshotFlowState,
  selectedNodeIds,
}) {
  const simulationSettingsStore = useSimulationSettingsStore()
  const libraryStore = useLibraryStore()
  const inspectionModuleStore = useInspectionModuleStore()
  const sessionMetadataStore = useSessionMetadataStore()
  const omexStore = useOmexStore()
  const protocolStore = useProtocolStore()
  const defaultParametersStore = useDefaultParametersStore()
  const { confirm, pickEach } = useConfirmDialog()

  const currentImportKey = ref(IMPORT_KEYS.INSTANCE_ARRAY)
  const currentExportKey = ref(EXPORT_KEYS.CELLML)
  const currentSendKey = ref(SEND_KEYS.OPENCOR)

  const { simulationSettings, plotConfig, parameterScanConfig } = storeToRefs(simulationSettingsStore)

  const importOptions = computed(() => [
    {
      key: IMPORT_KEYS.INSTANCE_ARRAY,
      label: 'Instance Array',
      icon: 'pi pi-th-large',
    },
    {
      key: IMPORT_KEYS.CELLML_FILE,
      label: 'CellML File',
      icon: CellMLIcon,
    },
    // Only in builds that can convert CellDL.
    ...(getModuleFormat('celldl').isAvailable
      ? [
          {
            key: IMPORT_KEYS.CELLDL_FILE,
            label: 'CellDL Diagram',
            icon: 'pi pi-sitemap',
          },
        ]
      : []),
    {
      key: IMPORT_KEYS.MODULE_CONFIG,
      label: 'Module Config',
      icon: 'pi pi-wrench',
    },
    {
      key: IMPORT_KEYS.PARAMETER,
      label: 'Parameters',
      icon: 'pi pi-sliders-h',
    },
    {
      key: IMPORT_KEYS.TURTLE,
      label: 'Module Annotations',
      icon: 'pi pi-tags',
    },
    {
      key: IMPORT_KEYS.OMEX,
      label: 'COMBINE Archive',
      icon: CombineIcon,
    },
  ])

  const { mode: currentImportMode, isDisabled: currentImportDisabled } = useModeMenu(importOptions, currentImportKey)

  /** Resolves the selected nodes into a scope, to export on their own. */
  const resolveSelectionScope = () => resolveScope(selectedNodeIds.value, nodes.value, edges.value, inspectionModuleStore.modules)

  /**
   * Checks the selection before it is exported: errors stop the export, and warnings ask to go on.
   *
   * @returns {Promise<boolean>} Whether to export.
   */
  const confirmSelectionExport = async () => {
    const { errors, warnings } = summariseScopeReport(checkScope(resolveSelectionScope(), libraryStore))
    if (errors.length) {
      notify.error({ title: 'Selection can’t be exported', message: errors.join('\n') })
      return false
    }
    if (!warnings.length) return true
    return confirm({
      header: 'Export Selection',
      message: warnings.map((warning) => `• ${warning}`).join('\n'),
      severity: 'warning',
      acceptLabel: 'Export',
      rejectLabel: 'Cancel',
    })
  }

  // The port each variable both a label port and an annotation coupling use is written in, as chosen for the CA
  // export under way.
  let caPortChoices = new Map()

  /**
   * Asks which port each variable both a label port and an annotation coupling use is written in, the annotation
   * port first.
   *
   * @returns {Promise<Map<string, string>|null>} The choices, or null when cancelled.
   */
  const chooseCaPorts = async () => {
    const conflicts = findCaPortConflicts(nodes.value, edges.value)
    if (!conflicts.length) return new Map()
    return pickEach({
      header: 'Export to Circulatory Autogen',
      message: 'CA writes a variable in one port. Choose the port for each variable in both a label port and an annotation port.',
      severity: 'warning',
      acceptLabel: 'Export',
      rows: conflicts.map(({ key, instance, variable, labelPort, annotationPort }) => ({
        key,
        label: `${instance}.${variable}`,
        choices: [
          { label: `${annotationPort} (annotation)`, value: 'annotation' },
          { label: `${labelPort} (label)`, value: 'label' },
        ],
        value: 'annotation',
      })),
    })
  }

  /**
   * Checks the workspace can be exported to CA, with the ports chosen for it, before asking where to save it.
   *
   * @returns {Promise<boolean>} Whether to export.
   */
  const confirmCaExport = async () => {
    const choices = await chooseCaPorts()
    if (!choices) return false
    const blocker = findCaExportBlocker(nodes.value, edges.value, libraryStore, { portChoices: choices })
    if (blocker) notify.error({ title: 'Export failed', message: blocker })
    caPortChoices = choices
    return !blocker
  }

  /**
   * Builds the modular CellML of the model, or of a scope on its own, and warns of any sidecar it leaves out.
   *
   * @param {ReturnType<typeof resolveScope>|null} [scope]
   * @param {Object} [options] - See buildModularModel.
   * @returns {Promise<Object>} From buildModularModel, run in the libCellML worker.
   */
  const buildModular = async (scope = null, options = {}) => {
    const inputs = scope
      ? scopedModelInputs(scope, libraryStore)
      : { nodes: nodes.value, edges: edges.value, inspectionModules: inspectionModuleStore.modules, options: {} }
    const modular = await buildModularModelInBackground(inputs.nodes, inputs.edges, libraryStore, inputs.inspectionModules, {
      ...inputs.options,
      ...options,
    })
    if (modular.warnings.length) notify.warning({ title: 'Module annotations', message: modular.warnings.join(' ') })
    return modular
  }

  /**
   * Builds the OMEX archive of the whole model, or of a scope on its own: its modular model, its instances'
   * plotted variables and parameter scans, and a snapshot of just its nodes.
   *
   * @param {string} finalName
   * @param {ReturnType<typeof resolveScope>|null} [scope]
   * @param {(flat: string) => Array<{location: string, format: string, text: string}>} [extraFilesOf] - The files to
   *   add (see generateOmexArchive), given the model's flattened CellML.
   * @returns {Promise<Blob>}
   */
  const generateOmexArchiveAction = async (finalName, scope = null, extraFilesOf = () => []) => {
    const cellmlFileName = omexStore.cellmlFileName
    const modular = await buildModular(scope, { mainFileName: cellmlFileName })
    const inScope = (selection) => !scope || scope.nodeIds.includes(selection.nodeId)
    const scanConfig = { ...parameterScanConfig.value, selections: (parameterScanConfig.value?.selections ?? []).filter(inScope) }
    const extractedData = await extractVoiAndParametersFromModelInBackground(modular.flat, scanConfig)
    const snapshot = snapshotFlowState(scope?.nodeIds ?? null)

    return generateOmexArchive(
      { blob: new Blob([modular.main], { type: 'application/x.vnd.cellml+xml' }), flat: modular.flat },
      snapshot,
      {
        simulationSettings: simulationSettings.value,
        plotConfig: resolvePlotConfig(plotConfig.value, scope?.nodes ?? nodes.value),
        parameterScanConfig: scanConfig,
      },
      // A selection is never the model as imported.
      {
        extractedData,
        modified: scope ? true : hasModelChanged.value,
        cellmlFileName,
        moduleFiles: modular.files,
        unitsFiles: libraryStore.availableUnits,
        annotationFiles: modular.sidecars,
        extraFiles: extraFilesOf(modular.flat),
      }
    )
  }

  /**
   * Builds the CUFLynx archive: the OMEX archive, with the workflow an imported study carries brought up to date with
   * the model, so the workflow's steps run the model as it is now.
   *
   * - A module array target is rewritten by workflowFiles.
   * - A plain CellML target that is the study's model needs nothing more, as every export writes that model.
   * - A plain CellML target that is the workflow's own copy is overwritten with the flattened model once the model has
   *   changed. The files the old copy imported stay in the archive.
   * - Such a copy is left, with a warning, when the target also names a parameters file.
   *
   * @param {string} finalName
   * @returns {Promise<Blob>}
   * @throws {Error} When the archive carries a workflow that targets a module array and the model can't be exported to CA.
   */
  const generateCuflynxArchiveAction = async (finalName) => {
    const extras = omexStore.preservedExtras
    const cellmlTarget = findCellmlTarget(extras)
    if (cellmlTarget && cellmlTarget.location !== omexStore.cellmlFileName && hasModelChanged.value) {
      if (!cellmlTarget.parameters) {
        return generateOmexArchiveAction(finalName, null, (flat) => [
          { location: cellmlTarget.location, format: COMBINE_FORMATS.cellml, text: flat },
        ])
      }
      // CA refuses a parameters file that names a constant the model lacks, and flattening moves constants to other components.
      notify.warning({
        title: 'Workflow not updated',
        message: `The study's workflow still runs the model as it was imported, as its parameters file, ${cellmlTarget.parameters}, is written for that model.`,
      })
    }
    if (!findModuleArrayWorkflow(extras)) return generateOmexArchiveAction(finalName)
    let caExport
    try {
      caExport = await buildCaExport(CUFLYNX_CA_NAME, nodes.value, edges.value, libraryStore, {
        getParameterSet: defaultParametersStore.getSet,
        derivations: defaultParametersStore.derivations,
        derivationParameters: defaultParametersStore.derivationParameters,
        hasObsData: Boolean(protocolStore.source),
        forWorkflow: true,
      })
    } catch (error) {
      throw new Error(`The study's workflow can't be brought up to date with the model: ${error.message}`)
    }
    const files = workflowFiles(extras, { fileName: CUFLYNX_CA_NAME, ...caExport })
    return generateOmexArchiveAction(finalName, null, () => files)
  }

  const hasSelection = computed(() => (selectedNodeIds.value?.length ?? 0) > 0)

  const selectionOmexOption = (key) => ({
    key,
    label: 'OpenCOR (selection)',
    icon: OpenCORIcon,
    disabled: !hasSelection.value,
    isSelection: true,
    suffix: '.omex',
    fileTypes: OMEX_FILE_TYPES,
    message: 'Generating OMEX archive of the selection for Web OpenCOR.',
    preflight: confirmSelectionExport,
    action: (finalName) => generateOmexArchiveAction(finalName, resolveSelectionScope()),
  })

  const exportOptions = computed(() => [
    {
      key: EXPORT_KEYS.CELLML,
      label: 'CellML',
      icon: CellMLIcon,
      suffix: '.zip',
      fileTypes: ZIP_FILE_TYPES,
      message: 'Generating the CellML model and its modules.',
      action: async () => zipModularModel(await buildModular()),
      successMessage: () => 'Model exported to CellML: a zip of model.cellml and the modules it imports.',
    },
    {
      key: EXPORT_KEYS.CA,
      label: 'Circulatory Autogen',
      icon: 'pi pi-box',
      suffix: '.zip',
      fileTypes: ZIP_FILE_TYPES,
      message: 'Generating and zipping CA files.',
      preflight: confirmCaExport,
      action: (finalName) =>
        generateExportZip(finalName, nodes.value, edges.value, libraryStore, protocolStore.source?.entry.payload ?? null, {
          getParameterSet: defaultParametersStore.getSet,
          derivations: defaultParametersStore.derivations,
          derivationParameters: defaultParametersStore.derivationParameters,
          portChoices: caPortChoices,
        }),
      successMessage: () => 'Circulatory Autogen export zip generated.',
    },
    {
      key: EXPORT_KEYS.OMEX,
      label: 'OpenCOR',
      icon: OpenCORIcon,
      suffix: '.omex',
      fileTypes: OMEX_FILE_TYPES,
      message: 'Generating OMEX archive for Web OpenCOR.',
      action: generateOmexArchiveAction,
      successMessage: async (blob, finalName) => {
        const url = buildOpenCorUrl(await createOmexDataFragment(blob))
        if (!url) return 'OMEX archive generated for Web OpenCOR. Open the saved file in OpenCOR.'
        return h('div', null, [
          'OMEX archive generated for Web OpenCOR. Open this model directly in ',
          h(
            'a',
            {
              href: url,
              rel: 'noopener noreferrer',
              style: { color: 'var(--p-primary-color)', fontWeight: 'bold' },
              target: '_blank',
            },
            'OpenCOR'
          ),
        ])
      },
    },
    {
      key: EXPORT_KEYS.CUFLYNX,
      label: 'CUFLynx',
      icon: CUFLynxIcon,
      suffix: '.omex',
      fileTypes: OMEX_FILE_TYPES,
      message: 'Generating OMEX archive for CUFLynx.',
      action: generateCuflynxArchiveAction,
      successMessage: () => 'CUFLynx export OMEX generated.',
      // A link that opens the archive in CUFLynx (`cuflynx://api?import=omex#<data URI>`) waits until CUFLynx can
      // register the protocol handler.
    },
    {
      key: EXPORT_KEYS.CELLML_SELECTION,
      label: 'CellML (selection)',
      icon: CellMLIcon,
      disabled: !hasSelection.value,
      isSelection: true,
      suffix: '.zip',
      fileTypes: ZIP_FILE_TYPES,
      message: 'Generating the CellML model of the selection and its modules.',
      preflight: confirmSelectionExport,
      action: async () => zipModularModel(await buildModular(resolveSelectionScope())),
      successMessage: () => 'Selection exported to CellML: a zip of model.cellml and the modules it imports.',
    },
    selectionOmexOption(EXPORT_KEYS.OMEX_SELECTION),
  ])

  const { mode: currentExportMode, isDisabled: currentExportDisabled } = useModeMenu(exportOptions, currentExportKey)

  const sendOptions = computed(() => [
    {
      key: SEND_KEYS.OPENCOR,
      label: 'OpenCOR',
      icon: OpenCORIcon,
      suffix: '.omex',
      fileTypes: OMEX_FILE_TYPES,
      message: 'Generating OMEX archive for Web OpenCOR.',
      action: generateOmexArchiveAction,
    },
    selectionOmexOption(SEND_KEYS.OPENCOR_SELECTION),
  ])

  const { mode: currentSendMode, isDisabled: currentSendDisabled } = useModeMenu(sendOptions, currentSendKey)

  const importMenuItems = computed(() =>
    importOptions.value.map((opt) => ({
      label: opt.label,
      icon: opt.icon,
      disabled: !!opt.disabled,
      command: () => performImport(opt),
    }))
  )

  /**
   * Builds menu items for options, with a separator before the selection-only ones.
   *
   * @param {Array<Object>} options
   * @param {Function} onSelect - Called with the chosen option.
   * @returns {Array<Object>}
   */
  const buildMenuItems = (options, onSelect) =>
    options.flatMap((opt, index) => [
      ...(opt.isSelection && !options[index - 1]?.isSelection ? [{ separator: true }] : []),
      {
        label: opt.label,
        icon: opt.icon,
        disabled: opt.disabled || !opt.action,
        command: () => onSelect(opt),
      },
    ])

  // The whole-model modes to fall back to when a remembered selection mode has nothing selected.
  let wholeModelExportKey = currentExportKey.value
  let wholeModelSendKey = currentSendKey.value

  const exportMenuItems = computed(() =>
    buildMenuItems(exportOptions.value, (opt) => {
      currentExportKey.value = opt.key
      if (!opt.isSelection) wholeModelExportKey = opt.key
      return performExport(opt)
    })
  )

  const sendMenuItems = computed(() =>
    buildMenuItems(sendOptions.value, (opt) => {
      currentSendKey.value = opt.key
      if (!opt.isSelection) wholeModelSendKey = opt.key
      return performSend(opt)
    })
  )

  watch(hasSelection, (isSelected) => {
    if (isSelected) return
    if (currentExportMode.value?.isSelection) currentExportKey.value = wholeModelExportKey
    if (currentSendMode.value?.isSelection) currentSendKey.value = wholeModelSendKey
  })

  const triggerCurrentImport = () => {
    performImport(currentImportMode.value)
  }

  const triggerCurrentSend = () => {
    performSend(currentSendMode.value)
  }

  const performImport = (mode) => {
    currentImportKey.value = mode.key
    currentImportConfig.value = getImportConfig(mode.key)

    if (currentImportConfig.value) {
      importDialogVisible.value = true
    }
  }

  const performExport = async (mode) => {
    if (mode.preflight && !(await mode.preflight())) return
    const baseName = sessionMetadataStore.lastSaveName
    const fileTypes = mode.fileTypes || ZIP_FILE_TYPES

    const result = await getFileHandle(baseName, fileTypes, mode.suffix)
    if (result.success && result.handle) {
      onExportConfirm(result.cleanName, result.handle)
    } else if (result.needsLegacyDialog) {
      exportDialogVisible.value = true
    }
  }

  const performSend = async (mode) => {
    if (mode.preflight && !(await mode.preflight())) return
    const baseName = sessionMetadataStore.lastSaveName

    const notification = notify.info({ title: 'Sending...', message: mode.message, duration: 0 })
    try {
      const blob = await mode.action(baseName)
      // Open the generated OMEX archive in Web OpenCOR
      // This needs to change to support other send modes in the future, but for now we only have OpenCOR.
      const url = buildOpenCorUrl(await createOmexDataFragment(blob))
      if (url) {
        window.open(url, '_blank', 'noreferrer')
      } else {
        notify.error({
          title: 'Send failed',
          message: 'The model is too large to send to Web OpenCOR by link. Export it to OpenCOR and open the saved file in OpenCOR instead.',
        })
      }
    } catch (error) {
      notify.error({ title: 'Send failed', message: error.message })
    } finally {
      notification?.close?.()
    }
  }

  const triggerCurrentExport = () => {
    if (currentExportMode.value) {
      performExport(currentExportMode.value)
    }
  }

  return {
    currentExportMode,
    currentImportMode,
    currentSendMode,
    exportMenuItems,
    importMenuItems,
    sendMenuItems,
    currentExportDisabled,
    currentImportDisabled,
    currentSendDisabled,
    triggerCurrentExport,
    triggerCurrentImport,
    triggerCurrentSend,
  }
}
