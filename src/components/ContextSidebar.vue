<template>
  <ResizableLibraryPanel
    v-model:collapsed="isCollapsed"
    side="right"
    class="context-panel"
    data-testid="context-panel"
    :title="activeTab.label"
    subject="context panel"
    :initial-width="initialWidth"
    :min-width="minWidth"
    :max-width="maxWidth"
    @resize="emit('resize', $event)"
  >
    <!-- The header names the tab; what the tab's own heading used to add follows it. -->
    <template v-if="titleDetail" #title-detail>{{ titleDetail }}</template>
    <template v-if="activeTabId === 'sysmod'" #header-actions>
      <Button
        label="New"
        icon="pi pi-plus"
        size="small"
        outlined
        @click="emit('open-inspection-module-dialog')"
      />
    </template>

    <!-- The tabs only switch panels; the hamburger at the top-right opens and closes it. -->
    <Tabs :value="activeTabId" class="context-tabs">
      <TabList>
        <Tab
          v-for="tab in tabs"
          :key="tab.id"
          :value="tab.id"
          :tabindex="tab.id === activeTabId ? 0 : -1"
          :aria-label="tab.label"
          :data-testid="`context-tab-${tab.id}`"
          v-hint.left="tab.label"
          @click="activeTabId = tab.id"
        >
          <i :class="['pi', tab.icon]"></i>
        </Tab>
      </TabList>

      <TabPanels>
        <!-- ── Global functions & constants ──────────────────────────────── -->
        <TabPanel value="global">
          <section class="context-section context-section--global">

            <div v-if="globalConstantRows.length > 0" class="table-search-input">
              <SearchField
                v-model="globalConstantSearch"
                :hint="false"
                label="Search constants"
                placeholder="Search constants..."
                size="small"
                @clear="globalConstantSearch = ''"
              />
            </div>

              <div v-if="globalConstantRows.length === 0" class="empty-hint">
                No global constants defined yet.
              </div>

              <div v-else-if="filteredGlobalConstantRows.length === 0" class="empty-hint">
                No constants match your search.
              </div>

              <div v-else class="table-flex-wrapper" style="margin-top: 0.5rem;">
                <DataTable
                  :value="filteredGlobalConstantRows"
                  dataKey="name"
                  scrollable
                  scrollHeight="flex"
                  class="p-datatable-sm parameters-table"
                  :rowClass="(row) => newlyAddedNames.has(row.name) ? 'global-constant-row--new' : ''"
                >
                  <Column field="name" bodyClass="small-text-col" header="Name" style="min-width: 90px">
                    <template #body="slotProps">
                      <span :title="slotProps.data.name">{{ slotProps.data.name }}</span>
                    </template>
                  </Column>
                  
                  <Column field="value" header="Value" style="width: 110px">
                    <template #body="slotProps">
                      <InputText
                        v-model="slotProps.data.value"
                        size="small"
                        class="w-full"
                        placeholder="Value..."
                        @change="handleGlobalConstantChange(slotProps.data)"
                      />
                    </template>
                  </Column>
                  
                  <Column field="units" bodyClass="small-text-col" header="Units" style="min-width: 80px">
                    <template #body="slotProps">
                      <span :title="slotProps.data.units">{{ slotProps.data.units || '—' }}</span>
                    </template>
                  </Column>
                </DataTable>
              </div>

              <template v-if="derivationInputs.length > 0">
                <div class="derivation-inputs-title">Derivation inputs</div>
                <DataTable :value="derivationInputs" dataKey="key" class="p-datatable-sm parameters-table" data-testid="derivation-inputs">
                  <Column header="Name" bodyClass="small-text-col" style="min-width: 90px">
                    <template #body="slotProps">
                      <span :title="`${slotProps.data.key}: ${slotProps.data.source}`">{{ slotProps.data.key }}</span>
                    </template>
                  </Column>
                  <Column header="Value" style="width: 110px">
                    <template #body="slotProps">
                      <InputText
                        :model-value="slotProps.data.value"
                        size="small"
                        class="w-full"
                        :class="{ 'derivation-input--taken': !slotProps.data.isOwn }"
                        :title="slotProps.data.isOwn ? 'Set for this derivation' : `From the ${slotProps.data.source}`"
                        @change="setDerivationInput(slotProps.data, $event.target.value)"
                      />
                    </template>
                  </Column>
                  <Column field="units" bodyClass="small-text-col" header="Units" style="min-width: 80px" />
                </DataTable>
              </template>
          </section>
        </TabPanel>

        <!-- ── Parameters of the selected node ─────────────────────────────── -->
        <TabPanel value="params">
          <section class="context-section context-section--params">
            <template v-if="selectedNode && !isMultipleSelected">

              <div v-if="parameterRows.length > 0" class="table-search-input">
                <SearchField
                  v-model="parameterSearch"
                  :hint="false"
                  label="Search parameters"
                  placeholder="Search parameters..."
                  size="small"
                  @clear="parameterSearch = ''"
                />
              </div>

              <div v-if="!parameterRowsNode" />

              <div v-else-if="parameterRows.length === 0" class="empty-hint">
                This instance has no parameters.
              </div>

              <div v-else-if="filteredParameterRows.length === 0" class="empty-hint">
                No parameters match your search.
              </div>

              <div v-else-if="isParamsVisible" class="table-flex-wrapper">
                <DataTable
                  ref="parameterTableRef"
                  :key="parameterTableKey"
                  :value="filteredParameterRows"
                  dataKey="name"
                  scrollable
                  scrollHeight="flex"
                  :virtualScrollerOptions="parameterVirtualScrollerOptions"
                  class="p-datatable-sm parameters-table"
                >
                  <Column field="name" bodyClass="small-text-col" header="Name" style="min-width: 90px" />
                  <Column field="value" header="Value" style="min-width: 70px">
                    <template #body="slotProps">
                      <span
                        v-if="isDerivedRow(slotProps.data)"
                        class="text-muted"
                        :title="`Set by derivation ${slotProps.data.derivation}`"
                      >{{ slotProps.data.value }} <i class="pi pi-calculator"></i></span>
                      <InputText
                        v-else-if="hasValueCell(slotProps.data.type)"
                        v-model="slotProps.data.value"
                        size="small"
                        :placeholder="valuePlaceholder(slotProps.data.type)"
                        class="w-full"
                        @change="handleParameterValueChange(slotProps.data)"
                      />
                      <span v-else class="text-muted">-</span>
                    </template>
                  </Column>
                  <Column field="units" bodyClass="small-text-col" header="Units" style="min-width: 80px" />
                  <Column field="type" header="Type" style="width: 100px">
                    <template #body="slotProps">
                      <Select
                        v-model="slotProps.data.type"
                        :options="typeOptionsFor(slotProps.data)"
                        :disabled="isTypeFixed(slotProps.data) || isDerivedRow(slotProps.data)"
                        optionLabel="label"
                        optionValue="value"
                        size="small"
                        class="w-full"
                        @change="handleParameterTypeChange(slotProps.data)"
                      />
                    </template>
                  </Column>
                </DataTable>
              </div>
            </template>
            <div v-else-if="isMultipleSelected" class="empty-state">
              <i class="pi pi-info-circle empty-state-icon"></i>
              <p>Parameter inspector is restricted to a single instance</p>
            </div>

            <div v-else class="empty-state">
              <i class="pi pi-info-circle empty-state-icon"></i>
              <p>Select an instance to edit its parameters here.</p>
            </div>
          </section>
        </TabPanel>

        <TabPanel value="sim">
          <SimulationPanel v-if="isSimulationVisible" />
        </TabPanel>

        <TabPanel value="sysmod">
          <section class="context-section context-section--modules">
            <div v-if="inspectionModuleStore.modules.length === 0" class="empty-hint">
              No inspection modules yet. Create one to sum variables that share the same units.
            </div>

            <div v-else class="module-card-list">
              <div v-for="module in inspectionModuleStore.modules" :key="module.id" class="module-card">
                <div class="module-card-header">
                  <div class="module-card-title-group">
                    <Button
                      icon="pi pi-pencil"
                      text
                      rounded
                      size="small"
                      :aria-label="`Edit ${module.name}`"
                      v-hint.top="'Edit module'"
                      @click="emit('open-inspection-module-dialog', module)"
                    />
                    <span class="module-card-name" :title="module.name">{{ module.name }}</span>
                  </div>
                  <div class="module-card-actions">
                    <span class="module-card-units-badge">{{ module.units || '—' }}</span>
                    <Button
                      icon="pi pi-trash"
                      text
                      rounded
                      size="small"
                      severity="danger"
                      :aria-label="`Delete ${module.name}`"
                      v-hint.top="'Delete module'"
                      @click="inspectionModuleStore.removeModule(module.id)"
                    />
                  </div>
                </div>
                <ul class="module-card-variable-list">
                  <li v-for="variable in module.variables" :key="variable.key" class="module-card-variable-item">
                    <span class="module-card-variable-sign" :class="{ negative: variable.sign === -1 }">
                      {{ variable.sign === -1 ? '-' : '+' }}
                    </span>
                    <span class="module-card-variable-node">{{ variable.nodeName }}</span>
                    <span class="module-card-variable-sep">·</span>
                    <span class="module-card-variable-name">{{ variable.variableName }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </section>
        </TabPanel>

        <!-- Properties follow the view: how pieces are shown in the physiology view, colours in the diagram. -->
        <TabPanel value="props">
          <section class="context-section context-section--global">
            <BioPropertiesPanel v-if="bioProperties" :properties="bioProperties" />
            <div v-else class="properties-panels">
              <NodeColourPanel />
              <EdgeAppearancePanel />
            </div>
          </section>
        </TabPanel>

      </TabPanels>
    </Tabs>
  </ResizableLibraryPanel>
</template>

<script setup>
import { computed, onUnmounted, ref, shallowRef, toRaw, watch } from 'vue'
import { useVueFlow } from '@vue-flow/core'

import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Tabs from 'primevue/tabs'
import TabList from 'primevue/tablist'
import Tab from 'primevue/tab'
import TabPanels from 'primevue/tabpanels'
import TabPanel from 'primevue/tabpanel'
import SearchField from './SearchField.vue'

import ResizableLibraryPanel from './ResizableLibraryPanel.vue'
import SimulationPanel from './simulation/SimulationPanel.vue'

import { FLOW_IDS } from '../utils/constants'
import { isTypeFixed, savedRowShown, typeOptionsFor } from '../utils/parameterRows'
import { detachReactivity } from '../utils/reactivity'
import { hasValueCell, valuePlaceholder } from '../utils/variables'

import { useNodeDataHistory } from '../composables/useNodeDataHistory'
import { useVirtualScrollerOptions } from '../composables/useVirtualScrollerOptions'
import { useInspectionModuleStore } from '../stores/inspectionModuleStore'
import { useLibraryStore } from '../stores/libraryStore'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { useProtocolStore } from '../stores/protocolStore'
import { derivationInputRows } from '../utils/parameters/derivedRows'
import { isSame } from '../utils/misc'
import EdgeAppearancePanel from './EdgeAppearancePanel.vue'
import NodeColourPanel from './NodeColourPanel.vue'
import BioPropertiesPanel from './bio/BioPropertiesPanel.vue'
import { nextPaint } from '../utils/layout'

const props = defineProps({
  initialWidth: {
    type: Number,
    default: 320,
  },
  minWidth: {
    type: Number,
    default: 260,
  },
  maxWidth: {
    type: Number,
    default: 480,
  },
  /** The open physiology view's properties (BioFlow's exposed `properties`), or null while the diagram shows. */
  bioProperties: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['resize', 'open-inspection-module-dialog'])

// Starts closed. It floats over the canvas, emitting its width (0 while closed) as
// `resize` so the workspace can keep its search box and minimap clear of it.
const isCollapsed = ref(true)

/**
 * The rows whose name or units contain a lower-case search term; every row for no term.
 *
 * @param {Array<{name: string, units?: string}>} rows
 * @param {string} term
 * @returns {Array<Object>}
 */
function filterByNameOrUnits(rows, term) {
  if (!term) return rows
  return rows.filter((row) => row.name.toLowerCase().includes(term) || (row.units || '').toLowerCase().includes(term))
}

// ── Vertical tab navigation ──────────────────────────────────────────────
const tabs = [
  { id: 'global', label: 'Global parameters', icon: 'pi-globe' },
  { id: 'params', label: 'Instance parameters', icon: 'pi-sliders-h' },
  { id: 'sim', label: 'Simulation', icon: 'pi-chart-line' },
  { id: 'sysmod', label: 'Inspection modules', icon: 'pi-question-circle' },
  { id: 'props', label: 'Properties', icon: 'pi-wrench' },
]
const activeTabId = ref('global')
const activeTab = computed(() => tabs.find((tab) => tab.id === activeTabId.value))

const libraryStore = useLibraryStore()
const inspectionModuleStore = useInspectionModuleStore()

const { getSelectedNodes, updateNodeData, userSelectionActive } = useVueFlow(FLOW_IDS.MAIN)
const { recordEdit } = useNodeDataHistory(FLOW_IDS.MAIN)

const selectedNode = computed(() => getSelectedNodes.value[0] || null)

const isMultipleSelected = computed(() => getSelectedNodes.value.length > 1)

const isParamsVisible = computed(() => !isCollapsed.value && activeTabId.value === 'params')
const isSimulationVisible = computed(() => !isCollapsed.value && activeTabId.value === 'sim')

/**
 * Opens the panel on a tab.
 *
 * @param {string} tabId
 */
function showTab(tabId) {
  activeTabId.value = tabId
  isCollapsed.value = false
}

/** Hides the panel, leaving only its hamburger. */
function collapse() {
  isCollapsed.value = true
}

defineExpose({ showTab, collapse })

// ── Global constants (top subsection) ───────────────────────────────────────
const globalConstantRows = ref([])
const globalConstantSearch = ref('')
const newlyAddedNames = ref(new Set())

const filteredGlobalConstantRows = computed(() => {
  const term = globalConstantSearch.value.trim().toLowerCase()
  return filterByNameOrUnits(globalConstantRows.value, term)
})

let hasInitialisedGlobalConstants = false
let highlightTimeoutId = null

watch(
  () => libraryStore.globalVariables,
  (map, previous) => {
    // Undo or redo of a global constant changes only the store, so the parameter rows shown take its values in
    // place. Not on the first run: the rows are built from the store.
    if (previous) {
      parameterRows.value.forEach((row) => {
        if (row.type === 'global_constant' && map.has(row.name)) row.value = map.get(row.name).value
      })
    }

    const previousNames = new Set(globalConstantRows.value.map((row) => row.name))

    globalConstantRows.value = Array.from(map.entries())
      .map(([name, data]) => ({
        name,
        value: data?.value,
        units: data?.units,
        data_reference: data?.data_reference,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))

    if (!hasInitialisedGlobalConstants) {
      hasInitialisedGlobalConstants = true
      return
    }

    const addedNames = Array.from(map.keys()).filter((name) => !previousNames.has(name))
    if (addedNames.length === 0) return

    newlyAddedNames.value = new Set(addedNames)

    clearTimeout(highlightTimeoutId)
    highlightTimeoutId = setTimeout(() => {
      newlyAddedNames.value = new Set()
    }, 2200)
  },
  { immediate: true, deep: true }
)

function handleGlobalConstantChange(row) {
  recordEdit({
    type: 'edit-global-constant',
    nodeIds: [],
    keys: [],
    apply: () => libraryStore.assignGlobalConstant(row.name, row.value, row.units, row.data_reference, true),
  })
}

onUnmounted(() => {
  clearTimeout(highlightTimeoutId)
})

// ── The study's derivations: their own parameters, and the rows they set ────
const defaultParameters = useDefaultParametersStore()
const protocolStore = useProtocolStore()

/** Whether one of the study's CellML derivations sets a row's value, which the row then only shows. */
const isDerivedRow = (row) => Boolean(row.derivation) && defaultParameters.derivations.has(row.derivation)

/** Each derivation's data and input items and fixed constants, with the value each takes. */
const derivationInputs = computed(() =>
  derivationInputRows(defaultParameters.derivations, defaultParameters.derivationParameters, protocolStore.source?.document).map(
    (row) => ({ ...row, key: `${row.derivation}/${row.symbol}` }),
  ),
)

/** The derivations' own parameters as plain data, to compare and restore. */
const ownParametersState = () => Array.from(defaultParameters.derivationParameters, ([name, params]) => [name, Array.from(params)])

/**
 * Sets a derivation input as the derivation's own parameter, as one undo step; the rows it sets follow.
 *
 * @param {{derivation: string, symbol: string, units: string}} row
 * @param {string} value
 */
function setDerivationInput(row, value) {
  const states = { before: ownParametersState() }
  const previous = defaultParameters.derivationParameters.get(row.derivation)?.get(row.symbol)
  recordEdit({
    type: 'edit-derivation-input',
    nodeIds: [],
    keys: [],
    apply: () => {
      defaultParameters.setDerivationParameter(row.derivation, row.symbol, {
        value: value.trim(),
        units: row.units,
        data_reference: previous?.data_reference || 'phlynx',
        extra: previous?.extra ?? {},
      })
      states.after = ownParametersState()
    },
    library: {
      isAt: (side) => isSame(ownParametersState(), states[side]),
      restore: (side) => {
        defaultParameters.derivationParameters = new Map(states[side].map(([name, params]) => [name, new Map(params)]))
      },
    },
  })
}

// ── Selected node parameters (lower subsection) ─────────────────────────────
const parameterRows = ref([])
/** Node the current `parameterRows` were built from; lags `selectedNode` until the deferred rebuild lands. */
const parameterRowsNode = shallowRef(null)

/** What the active tab adds to the panel header: a count, or the instance being edited. */
const titleDetail = computed(() => {
  switch (activeTabId.value) {
    case 'global':
      return `(${globalConstantRows.value.length})`
    case 'sysmod':
      return `(${inspectionModuleStore.modules.length})`
    case 'params': {
      if (!selectedNode.value || isMultipleSelected.value) return null
      const name = parameterRowsNode.value?.data?.name ?? selectedNode.value.data?.name ?? 'Selected instance'
      return `· ${name} (${parameterRows.value.length})`
    }
    default:
      return null
  }
})
const parameterSearch = ref('')
let pendingRowsRequestId = 0
// The variables the sidebar last wrote, so only changes made elsewhere (e.g. undo) rebuild the rows.
let lastWrittenVariables = null

const filteredParameterRows = computed(() => {
  const term = parameterSearch.value.trim().toLowerCase()
  return filterByNameOrUnits(parameterRows.value, term)
})

watch(selectedNode, () => {
  parameterSearch.value = ''
})

const parameterTableRef = ref(null)
const { virtualScrollerOptions: parameterVirtualScrollerOptions, tableKey: parameterTableKey } =
  useVirtualScrollerOptions(parameterRows, { shownRows: filteredParameterRows, tableRef: parameterTableRef })

/**
 * Build detached sidebar rows from a node's variables, showing the shared value for global constants.
 * @param {Object} node - Selected Vue Flow node.
 * @returns {Array<Object>} Parameter rows.
 */
function buildParameterRows(node) {
  return detachReactivity(node.data?.variables || []).map((row) => savedRowShown(row, libraryStore.getGlobalConstant))
}

// Rows are only built while visible, never mid box-select, and after the next paint so a click-then-drag stays smooth.
watch(
  [selectedNode, isParamsVisible, userSelectionActive],
  async ([node, isVisible, isSelecting]) => {
    const requestId = ++pendingRowsRequestId
    if (!isVisible || isSelecting) return

    if (!node) {
      parameterRows.value = []
      parameterRowsNode.value = null
      return
    }

    await nextPaint()
    if (requestId !== pendingRowsRequestId) return

    parameterRows.value = buildParameterRows(node)
    parameterRowsNode.value = node
  },
  { immediate: true }
)

watch(
  () => toRaw(parameterRowsNode.value?.data?.variables),
  (variables) => {
    if (!variables || variables === lastWrittenVariables) return
    parameterRows.value = buildParameterRows(parameterRowsNode.value)
  }
)

/**
 * Write one edited row back to its node, leaving the node's other variables as they are.
 * @param {Object} row - Edited sidebar row.
 * @param {Object} options
 * @param {boolean} options.isValueEdit - A value edit on a global constant overwrites the shared value.
 */
function persistParameterRow(row, { isValueEdit }) {
  // Write back to the node the rows came from, which may briefly differ from the current selection.
  const node = parameterRowsNode.value
  if (!node) return

  // Merge only what the sidebar edits, so saved fields it doesn't show (e.g. stateRole, initialiser) survive.
  const variables = (node.data?.variables || []).map((variable) =>
    variable.name === row.name ? { ...variable, value: row.value, type: row.type } : variable
  )

  recordEdit({
    type: 'edit-parameters',
    nodeIds: [node.id],
    keys: ['variables'],
    apply: () => {
      if (row.type === 'global_constant') {
        // Keep the shared units and reference, so one node's fields don't replace them.
        const shared = libraryStore.getGlobalConstant(row.name)
        libraryStore.assignGlobalConstant(
          row.name,
          row.value,
          shared?.units ?? row.units,
          shared?.data_reference ?? row.data_reference,
          isValueEdit
        )
      }
      lastWrittenVariables = detachReactivity(variables)
      updateNodeData(node.id, { variables: lastWrittenVariables })
    },
  })
}

function handleParameterValueChange(row) {
  persistParameterRow(row, { isValueEdit: true })
}

function handleParameterTypeChange(row) {
  // If a row just became a global constant, pull in whatever value is
  // already shared globally for that name instead of keeping the stale one.
  if (row.type === 'global_constant') {
    row.value = libraryStore.getGlobalConstant(row.name)?.value ?? row.value
  }
  persistParameterRow(row, { isValueEdit: false })
}
</script>

<style scoped>
:deep(.context-tabs.p-tabs) {
  flex: 1 1 auto;
  height: 100%;
  flex-direction: row;
  /* The aside's width less its padding and border, so the content fits at the minimum width */
  min-width: calc(v-bind('props.minWidth + "px"') - 2rem - 1px);
  min-height: 0;
  gap: 0.75rem;
}

:deep(.context-tabs .p-tablist) {
  flex-shrink: 0;
}

:deep(.context-tabs .p-tablist-tab-list) {
  flex-direction: column;
  gap: 0.35rem;
  border-right: 1px solid var(--p-content-border-color);
  border-width: 0 1px 0 0;
  padding-right: 0.75rem;
  background: transparent;
}

/* The built-in active-bar slides along the x-axis for horizontal tabs; it
   doesn't translate to a vertical rail, so we hide it and rely on the
   selected tab's own background/color instead. */
:deep(.context-tabs .p-tablist-active-bar) {
  display: none;
}

:deep(.context-tabs .p-tab) {
  width: 34px;
  height: 34px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 8px;
  font-size: 1rem;
}

:deep(.context-tabs .p-tab[aria-selected='true']) {
  background: color-mix(in srgb, var(--p-primary-color) 15%, transparent);
  color: var(--p-primary-color);
}

:deep(.context-tabs .p-tabpanels) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

:deep(.context-tabs .p-tabpanel) {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.context-section {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 auto;
}

.properties-panels {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  min-height: 0;
  overflow-y: auto;
}

.properties-panels > * {
  flex-shrink: 0;
}

:deep(.global-constant-row--new > td) {
  animation: global-constant-row-highlight 2.2s ease;
}

@keyframes global-constant-row-highlight {
  0% {
    background-color: color-mix(in srgb, var(--p-primary-color) 25%, transparent);
  }
  100% {
    background-color: transparent;
  }
}

.derivation-inputs-title {
  margin-top: 0.75rem;
  font-size: 0.8rem;
  font-weight: 600;
}

.derivation-input--taken {
  color: var(--p-text-muted-color);
}

.empty-hint {
  font-size: 0.8rem;
  color: var(--p-text-muted-color);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  flex: 1 1 auto;
  text-align: center;
  color: var(--p-text-muted-color);
  font-size: 0.85rem;
  padding: 1rem 0.5rem;
}

.empty-state-icon {
  font-size: 1.5rem;
  opacity: 0.6;
}

.table-flex-wrapper {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}

.parameters-table {
  width: 100%;
  font-size: 0.78rem;
}

.parameters-table :deep(.p-datatable-wrapper) {
  height: 100%;
}

.parameters-table :deep(.p-datatable-thead > tr > th) {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 0.4rem 0.5rem;
}

.parameters-table :deep(.p-datatable-tbody > tr > td) {
  font-size: 0.78rem;
  padding: 0.3rem 0.5rem;
}

.parameters-table :deep(.p-inputtext),
.parameters-table :deep(.p-select-label) {
  font-size: 0.78rem;
  padding-top: 0.25rem;
  padding-bottom: 0.25rem;
}

.table-search-input {
  margin-bottom: 0.5rem;
}

.text-muted {
  color: var(--p-text-muted-color);
}

/* ── Inspection modules tab ─────────────────────────────────────────────── */
.context-section--modules {
  overflow-y: auto;
}

.module-card-list {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.module-card {
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  padding: 0.65rem 0.75rem;
  background: color-mix(in srgb, var(--p-text-color) 4%, var(--p-content-background));
}

.module-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.module-card-title-group {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}

.module-card-name {
  font-size: 0.85rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.module-card-actions {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-shrink: 0;
}

.module-card-units-badge {
  font-size: 0.7rem;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--p-primary-color) 18%, var(--p-content-background));
  color: var(--p-primary-color);
}

.module-card-variable-list {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.module-card-variable-item {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.75rem;
  color: var(--p-text-muted-color);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.module-card-variable-sign {
  flex-shrink: 0;
  width: 1rem;
  text-align: center;
  font-weight: 700;
  color: var(--p-green-500, #22c55e);
}

.module-card-variable-sign.negative {
  color: var(--p-red-500, #ef4444);
}

.module-card-variable-node {
  color: var(--p-text-color);
  font-weight: 500;
}

.module-card-variable-sep {
  margin: 0 0.25rem;
}
</style>
