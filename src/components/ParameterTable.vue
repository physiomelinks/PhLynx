<template>
  <div class="parameters-tab-body">
    <div class="toolbar-container">
      <div class="search-group">
        <div class="search-input-wrapper flex-1">
          <SearchField
            v-model="searchQuery"
            :hint="false"
            :label="`Search by ${searchColumn}`"
            size="small"
            :placeholder="`Search by ${searchColumn}...`"
            @clear="searchQuery = ''"
          />
        </div>
        <Select
          v-model="searchColumn"
          :options="searchColumnOptions"
          optionLabel="label"
          optionValue="value"
          size="small"
          class="search-column"
        />
      </div>

      <!-- Selecting rows swaps the summary row for the bulk actions, so the toolbar keeps its height -->
      <div v-if="selectedRows.length && !valuesOnly" class="toolbar-row bulk-controls">
        <span class="bulk-label">{{ selectedRows.length }} selected. Set type:</span>
        <Select
          v-model="bulkTypeValue"
          size="small"
          :options="PARAMETER_TYPE_OPTIONS"
          optionLabel="label"
          optionValue="value"
          placeholder="Select type..."
          class="bulk-select"
        />
        <Button size="small" label="Apply" :disabled="!bulkTypeValue" @click="applyBulkType" />
        <Button size="small" label="Clear" severity="secondary" text @click="clearSelection" />
      </div>

      <div v-else class="toolbar-row issue-summary">
        <template v-if="issueChips.length">
          <span class="issue-summary-label">Show only:</span>
          <button
            v-for="chip in issueChips"
            :key="chip.key"
            type="button"
            class="issue-chip"
            :class="[`issue-chip--${chip.kind}`, { 'issue-chip--active': activeIssueKeys.includes(chip.key) }]"
            :aria-pressed="activeIssueKeys.includes(chip.key)"
            :title="activeIssueKeys.includes(chip.key) ? 'Showing only these. Click to show all again.' : 'Click to show only these'"
            @click="toggleIssueFilter(chip.key)"
          >
            <i :class="['pi', chip.icon]"></i>
            {{ chip.label }}
          </button>
        </template>
        <span class="legend-row">
          <span class="legend-item"><span class="legend-swatch legend-swatch--state"></span>State variable</span>
          <span class="legend-item"><span class="legend-swatch legend-swatch--initialiser"></span>Initial-value variable</span>
        </span>
      </div>
    </div>

    <div class="filled-table">
      <DataTable
        ref="tableRef"
        :key="tableKey"
        v-model:selection="selectedRows"
        :value="filteredParameterRows"
        dataKey="name"
        scrollable
        scrollHeight="flex"
        :virtualScrollerOptions="virtualScrollerOptions"
        tableStyle="min-width: 560px; table-layout: fixed"
        sortField="type"
        :sortOrder="1"
        :rowClass="parameterRowClass"
        class="p-datatable-sm parameters-table"
      >
        <Column v-if="!valuesOnly" selectionMode="multiple" headerStyle="width: 2rem" />
        <Column field="name" bodyClass="small-text-col" header="Name" sortable style="min-width: 120px">
          <template #body="slotProps">
            <span class="name-cell">
              <SanitisedInput
                v-if="!valuesOnly && isRenamableInitialiser(slotProps.data)"
                :model-value="displayedName(slotProps.data)"
                :sanitise="cleanName"
                :notice="duplicateNameNotice(slotProps.data)"
                placeholder="Initialiser name..."
                @update:model-value="(val) => onNameInput(slotProps.data, val)"
                @commit="(val) => onNameCommit(slotProps.data, val)"
                @revert="(event) => onNameRevert(slotProps.data, event)"
              />
              <span v-else class="cell-static-text">{{ slotProps.data.name }}</span>
              <Tag
                v-if="isSharedInitialiserRow(slotProps.data)"
                severity="info"
                class="shared-initialiser-badge"
                :value="`x${initialiserUsage.get(slotProps.data.name)}`"
                :title="`Initial value for: ${statesUsingInitialiser(slotProps.data.name).join(', ')}`"
              />
              <i
                v-if="connectionIcon(slotProps.data)"
                :class="['pi', connectionIcon(slotProps.data).icon, 'connection-flag']"
                :title="connectionIcon(slotProps.data).title"
              ></i>
            </span>
          </template>
        </Column>
        <Column field="value" header="Value" sortable style="width: 160px">
          <template #body="slotProps">
            <span
              v-if="slotProps.data.textInit"
              class="cell-static text-muted"
              title="Initial value set in the CellML text"
            >
              <span class="cell-static-text">{{ slotProps.data.textInit }}</span>
            </span>
            <span
              v-else-if="isDerivedRow(slotProps.data)"
              class="cell-static text-muted"
              :title="`Set by derivation ${slotProps.data.derivation}`"
            >
              <span class="cell-static-text">{{ slotProps.data.value }}</span>
              <i class="pi pi-calculator derived-flag"></i>
            </span>
            <Select
              v-else-if="slotProps.data.stateRole === 'state'"
              :key="`${slotProps.data.name}:${initialiserPickerKey}`"
              :model-value="slotProps.data.initialiser || NEW_INITIALISER_VALUE"
              :options="initialiserOptionsFor(slotProps.data)"
              optionLabel="label"
              optionValue="value"
              size="small"
              class="w-full"
              :disabled="valuesOnly"
              title="Which variable supplies this state's initial value"
              @update:model-value="(val) => onInitialiserPick(slotProps.data, val)"
            />
            <InputText
              v-else-if="hasValueCell(slotProps.data.type)"
              v-model="slotProps.data.value"
              size="small"
              :placeholder="valueCellPlaceholder(slotProps.data)"
              :class="['w-full', { 'value-input--ignored': ignoredNotices.has(slotProps.data.name) }]"
              :title="ignoredNotices.get(slotProps.data.name) ?? connectionTitle(slotProps.data)"
            />
            <span v-else class="cell-static text-muted" title="Computed elsewhere in the math">-</span>
          </template>
        </Column>
        <Column field="units" bodyClass="small-text-col" header="Units" sortable style="width: 152px">
          <template #body="slotProps">
            <SanitisedInput
              v-if="isManaged && !valuesOnly"
              :model-value="slotProps.data.units"
              :sanitise="cleanName"
              :notice="getUnitsNotice(slotProps.data)"
              :suggest="suggestUnits"
              floating
              placeholder="e.g. mV or mV/ms"
              @update:model-value="(units) => setLinkedUnits(rows, slotProps.data, units)"
            />
            <span
              v-else
              class="cell-static text-muted"
              :title="valuesOnly ? 'Set by the source the math is generated from' : 'Edit units in the CellML text'"
            >
              <span class="cell-static-text">{{ slotProps.data.units || '—' }}</span>
              <i
                v-if="getUnitsNotice(slotProps.data)"
                class="pi pi-exclamation-triangle units-flag"
                :title="getUnitsNotice(slotProps.data)"
              ></i>
            </span>
          </template>
        </Column>
        <Column field="type" header="Type" sortable style="width: 140px">
          <template #body="slotProps">
            <Select
              :model-value="slotProps.data.type"
              :options="typeOptionsFor(slotProps.data)"
              :disabled="valuesOnly || isTypeFixed(slotProps.data)"
              optionLabel="label"
              optionValue="value"
              size="small"
              class="w-full"
              @update:model-value="slotProps.data.type = $event"
            />
          </template>
        </Column>
      </DataTable>
    </div>
  </div>
</template>

<script setup>
/**
 * The parameter table: state/initialiser pairing, initialiser renaming, search, sort, bulk type
 * and the issue filter. Rows are edited in place; useMathSession decides when they're replaced.
 */
import { ref, reactive, computed, onUnmounted } from 'vue'

import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import InputText from 'primevue/inputtext'
import SearchField from './SearchField.vue'
import Select from 'primevue/select'
import Tag from 'primevue/tag'

import SanitisedInput from './SanitisedInput.vue'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { hasValueCell, initialiserNameOf, isEmpty, setLinkedUnits, valuePlaceholder } from '../utils/variables'
import { useVirtualScrollerOptions } from '../composables/useVirtualScrollerOptions'
import {
  describeConnection,
  isUnconnected as isRowUnconnected,
  isValueMissing,
  isTypeFixed as isRowTypeFixed,
  typeOptionsFor as rowTypeOptionsFor,
} from '../utils/parameterRows'
import { PARAMETER_TYPE_OPTIONS, NO_ACCESS } from '../utils/constants'
import { cleanName, getUniqueName } from '../utils/identifiers'
import { isInitialisable } from '../services/math/variableKinds'

const props = defineProps({
  rows: { type: Array, required: true },
  isManaged: { type: Boolean, default: true },
  isMissingUnits: { type: Function, required: true },
  /** Gets a row's unknown-units warning, or ''. */
  getUnitsNotice: { type: Function, required: true },
  issueChips: { type: Array, default: () => [] },
  /** The dialog's useIssueFilter() result. */
  issueFilter: { type: Object, required: true },
  /** Each variable's kind from useMathSession, or null before the first analysis. */
  variableKinds: { type: Map, default: null },
  /** The study's CellML derivations by name: a row one of them sets only shows its value. */
  derivations: { type: Map, default: () => new Map() },
  /** Names constant only because a connection supplies them, from useMathSession, or null. */
  connectionSupplied: { type: Set, default: null },
  /** Names whose value export ignores, as something else supplies them, to why. */
  ignoredNotices: { type: Map, default: () => new Map() },
  /** Row names to where each gets its value, `{state, from}`, from resolveBoundaryValues' `status`. */
  connectionStatus: { type: Map, default: () => new Map() },
  /** The types the instance's module config gives its variables (see configuredTypes). */
  configTypes: { type: Map, default: () => new Map() },
  /** Names the equations use. */
  mathReferences: { type: Set, default: () => new Set() },
  /** (typed) => units suggestions for the Units field, as SanitisedInput's `suggest`; null for none. */
  suggestUnits: { type: Function, default: null },
  /** Only values can be edited, as the math (names, units, types, initialisers) is generated from a source. */
  valuesOnly: { type: Boolean, default: false },
})

const { confirm } = useConfirmDialog()

/** Picker value meaning "create a new initialiser" rather than pick an existing variable. */
const NEW_INITIALISER_VALUE = '__new_initialiser__'

// The picker keeps its own selection, so a reverted pick remounts it to show the current initialiser.
const initialiserPickerKey = ref(0)

const selectedRows = ref([])

// Search state
const searchQuery = ref('')
const searchColumn = ref('name')
const searchColumnOptions = [
  { label: 'Name', value: 'name' },
  { label: 'Units', value: 'units' },
  { label: 'Type', value: 'type' },
]
const bulkTypeValue = ref('')

const activeIssueKeys = computed(() => props.issueFilter.activeKeys.value)
const toggleIssueFilter = (key) => props.issueFilter.toggle(key)

// ── Initialiser sharing: usage tracking, picker options, rename/reassign/cleanup ────────────────

/** Initialiser name to the number of states that use it. */
const initialiserUsage = computed(() => {
  const counts = new Map()
  for (const row of props.rows) {
    if (row.stateRole === 'state' && row.initialiser) {
      counts.set(row.initialiser, (counts.get(row.initialiser) ?? 0) + 1)
    }
  }
  return counts
})

/**
 * Checks whether any state uses a row as its initialiser.
 *
 * @param {Object} row
 * @returns {boolean}
 */
function isInitialiserRow(row) {
  return (initialiserUsage.value.get(row.name) ?? 0) > 0
}

/**
 * Checks whether more than one state uses a row as its initialiser.
 *
 * @param {Object} row
 * @returns {boolean}
 */
function isSharedInitialiserRow(row) {
  return (initialiserUsage.value.get(row.name) ?? 0) > 1
}

/**
 * Checks whether a row can be renamed from the table. Only non-computed initialisers qualify,
 * since renaming anything the math references would desync the CellML text.
 *
 * @param {Object} row
 * @returns {boolean}
 */
function isRenamableInitialiser(row) {
  if (row.stateRole === 'state') return false
  if (row.type === 'variable') return false
  return isInitialiserRow(row)
}

/**
 * Lists the states that use an initialiser.
 *
 * @param {string} name - The initialiser's name.
 * @returns {string[]} State names.
 */
function statesUsingInitialiser(name) {
  return props.rows.filter((row) => row.stateRole === 'state' && row.initialiser === name).map((row) => row.name)
}

/**
 * Gets the name a new initialiser for a state would get: `<state>_init`, suffixed if taken.
 * The picker label and createNewInitialiserFor both use it, so they always agree.
 *
 * @param {Object} stateRow
 * @returns {string}
 */
function nextAvailableInitialiserName(stateRow) {
  return getUniqueName(initialiserNameOf(stateRow.name), new Set(props.rows.map((row) => row.name)))
}

/** Rows that can initialise a state, by cleaned units, so each state's picker avoids a full-table scan. */
const initialisersByUnits = computed(() => {
  const index = new Map() // cleaned units -> rows[]
  for (const row of props.rows) {
    if (row.stateRole === 'state' || !isInitialisable(row, props.variableKinds)) continue
    const units = cleanName(row.units)
    if (!units) continue
    if (!index.has(units)) index.set(units, [])
    index.get(units).push(row)
  }
  return index
})

/**
 * Labels a picker option, marking variables a connection supplies and those the math computes.
 *
 * @param {Object} row
 * @returns {string}
 */
function initialiserLabel(row) {
  if (!isInitialisable(row, props.variableKinds)) return `${row.name} (time-varying)`
  const status = props.connectionStatus.get(row.name)
  const { option } = describeConnection(status)
  if (option) return `${row.name} ${option}`
  if (status?.state !== 'own' && props.connectionSupplied?.has(row.name)) return `${row.name} (set by connection)`
  return row.type === 'variable' ? `${row.name} (computed)` : row.name
}

/**
 * Builds a state's initial-value picker options: a new initialiser, or any constant, computed
 * constant or boundary condition with matching units. The current initialiser is always included, even when its units no
 * longer match or it changes over time.
 *
 * @param {Object} stateRow
 * @returns {Array<{label: string, value: string}>}
 */
function initialiserOptionsFor(stateRow) {
  const stateUnits = cleanName(stateRow.units)
  const candidates = (stateUnits ? initialisersByUnits.value.get(stateUnits) : undefined)?.filter((row) => row !== stateRow) ?? []

  if (stateRow.initialiser && !candidates.some((row) => row.name === stateRow.initialiser)) {
    const currentRow = props.rows.find((row) => row.name === stateRow.initialiser)
    if (currentRow) candidates.unshift(currentRow)
  }

  const options = [{ label: `New (${nextAvailableInitialiserName(stateRow)})`, value: NEW_INITIALISER_VALUE }]
  candidates.forEach((row) => {
    options.push({ label: initialiserLabel(row), value: row.name })
  })
  return options
}

/**
 * Adds a new initialiser row for a state.
 *
 * @param {Object} stateRow
 * @returns {string} The new row's name.
 */
function createNewInitialiserFor(stateRow) {
  const name = nextAvailableInitialiserName(stateRow)

  props.rows.push({
    name,
    value: '',
    units: stateRow.units,
    type: 'constant',
    access: NO_ACCESS,
  })
  return name
}

/**
 * Checks whether switching a state away from an initialiser would leave it unused: no other
 * state uses it as an initialiser and no equation uses it.
 *
 * @param {string} name - The state's current initialiser.
 * @returns {boolean}
 */
function wouldOrphanInitialiser(name) {
  if (!name || !props.rows.some((row) => row.name === name)) return false
  return (initialiserUsage.value.get(name) ?? 0) <= 1 && !props.mathReferences.has(name)
}

/**
 * Points a state at the picked initialiser, creating one when "New" is picked. An old initialiser
 * left unused is removed, after asking first if that would lose its value; nothing changes if the
 * person reverts.
 *
 * @param {Object} stateRow
 * @param {string} selectedValue - A row name, or NEW_INITIALISER_VALUE.
 * @returns {Promise<void>}
 */
async function onInitialiserPick(stateRow, selectedValue) {
  const previousName = stateRow.initialiser
  if (selectedValue === previousName) return

  const orphanedRow = wouldOrphanInitialiser(previousName) ? props.rows.find((row) => row.name === previousName) : null
  if (orphanedRow && !isEmpty(orphanedRow.value)) {
    const proceed = await confirm({
      header: 'Switch initialiser?',
      message: `"${previousName}" only sets ${stateRow.name}'s initial value. Proceeding removes "${previousName}" and its value (${orphanedRow.value}) from the parameter table.`,
      severity: 'warning',
      acceptLabel: 'Proceed',
      rejectLabel: 'Revert',
    })
    if (!proceed) {
      initialiserPickerKey.value++
      return
    }
  }

  stateRow.initialiser = selectedValue === NEW_INITIALISER_VALUE ? createNewInitialiserFor(stateRow) : selectedValue

  if (orphanedRow) {
    const index = props.rows.indexOf(orphanedRow)
    if (index !== -1) props.rows.splice(index, 1)
  }
}

// Names being typed, by row. A rename commits once, on blur or Enter, because each commit
// re-parses the CellML; the table re-sorts at that point.
const pendingRenameEdits = reactive(new Map()) // row -> pending name

/**
 * Gets the name shown in a row's input, including any uncommitted edit.
 *
 * @param {Object} row
 * @returns {string}
 */
function displayedName(row) {
  return pendingRenameEdits.get(row) ?? row.name
}

/**
 * Records a name as it's typed, without committing it.
 *
 * @param {Object} row
 * @param {string} newName
 */
function onNameInput(row, newName) {
  pendingRenameEdits.set(row, newName)
}

/**
 * Commits a rename when the person leaves the field or presses Enter.
 *
 * @param {Object} row
 * @param {string} newName - The sanitised name.
 */
function onNameCommit(row, newName) {
  pendingRenameEdits.delete(row)
  commitRename(row, newName)
}

/**
 * Abandons an uncommitted rename on Escape, and stops the key closing the dialog.
 *
 * @param {Object} row
 * @param {KeyboardEvent} [event]
 */
function onNameRevert(row, event) {
  if (!pendingRenameEdits.has(row)) return
  event?.stopPropagation()
  pendingRenameEdits.delete(row)
}

/** Commits any rename still being typed; runs before save and on unmount. */
function flushPendingRenames() {
  for (const [row, pendingName] of pendingRenameEdits.entries()) {
    pendingRenameEdits.delete(row)
    commitRename(row, pendingName)
  }
}

/**
 * Renames an initialiser and repoints the states using it. A name that collides is refused.
 *
 * @param {Object} row
 * @param {string} newName
 */
function commitRename(row, newName) {
  const oldName = row.name
  const cleaned = cleanName(newName)
  if (!cleaned || cleaned === oldName) return

  const collides = props.rows.some((other) => other !== row && cleanName(displayedName(other)) === cleaned)
  if (collides) return // the live notice already communicates this - just refuse the change

  row.name = cleaned
  props.rows.forEach((other) => {
    if (other.stateRole === 'state' && other.initialiser === oldName) other.initialiser = cleaned
  })
}

/**
 * Gets the warning for a typed name that another row already uses. Save also blocks duplicates.
 *
 * @param {Object} row
 * @returns {string} The warning, or ''.
 */
function duplicateNameNotice(row) {
  const cleaned = cleanName(displayedName(row))
  if (!cleaned) return ''
  const isDuplicate = props.rows.some((other) => other !== row && cleanName(displayedName(other)) === cleaned)
  return isDuplicate ? `"${cleaned}" is already used by another variable` : ''
}

/**
 * Gets a row's CSS classes: a left-edge colour for states and initialisers, and a highlight for issues.
 *
 * @param {Object} row
 * @returns {Object<string, boolean>}
 */
function parameterRowClass(row) {
  return {
    'parameter-row--unresolved': props.isMissingUnits(row) || isValueMissing(row) || isUnconnected(row),
    'parameter-row--state': row.stateRole === 'state',
    'parameter-row--initialiser': isInitialiserRow(row),
    'parameter-row--ignored': props.ignoredNotices.has(row.name),
  }
}

// ── Connections ──────────────────────────────────────────────────────────────

const isUnconnected = (row) => isRowUnconnected(row, props.connectionStatus)

/**
 * Gets the value field's placeholder: where a connection supplies the value from, or that one is needed.
 *
 * @param {Object} row
 * @returns {string}
 */
function valueCellPlaceholder(row) {
  const { placeholder } = describeConnection(props.connectionStatus.get(row.name))
  if (placeholder) return placeholder
  return isValueMissing(row) ? 'Value required' : valuePlaceholder(row.type)
}

/**
 * Describes where a boundary condition's value comes from, for the value field's tooltip.
 *
 * @param {Object} row
 * @returns {string|undefined}
 */
function connectionTitle(row) {
  return describeConnection(props.connectionStatus.get(row.name)).title
}

/**
 * Gets the icon beside a row's name showing how it's connected, or null when it isn't flagged.
 *
 * @param {Object} row
 * @returns {{icon: string, title: string}|null}
 */
function connectionIcon(row) {
  const status = props.connectionStatus.get(row.name)
  const configType = props.configTypes.get(row.name)
  if (row.type === 'variable' && configType && configType !== 'variable' && status?.state !== 'overdetermined') {
    return {
      icon: 'pi-info-circle',
      title: `Computed by its math, though its module config says ${configType.replace('_', ' ')}: exported as a variable, with a config of its own`,
    }
  }
  return describeConnection(status).icon
}

/** Rows passing the issue filter and the search. */
const filteredParameterRows = computed(() => {
  const rows = props.rows.filter(props.issueFilter.isShown)

  if (!searchQuery.value.trim()) return rows
  const query = searchQuery.value.toLowerCase()
  const columnKey = searchColumn.value
  return rows.filter((row) => String(row[columnKey] || '').toLowerCase().includes(query))
})

const tableRef = ref(null)
const { virtualScrollerOptions, tableKey } = useVirtualScrollerOptions(
  computed(() => props.rows),
  { shownRows: filteredParameterRows, tableRef }
)

// ── Row types ────────────────────────────────────────────────────────────────

/** Whether one of the study's CellML derivations sets a row's value, which the row then only shows. */
const isDerivedRow = (row) => Boolean(row.derivation) && props.derivations.has(row.derivation)
const isTypeFixed = (row) => isDerivedRow(row) || isRowTypeFixed(row, props.variableKinds)
const typeOptionsFor = (row) => rowTypeOptionsFor(row, props.variableKinds)

/** Applies the bulk type to the selected rows, skipping any row that can't take it. */
function applyBulkType() {
  if (!bulkTypeValue.value || selectedRows.value.length === 0) return
  const targetType = bulkTypeValue.value
  selectedRows.value.forEach((row) => {
    if (isTypeFixed(row)) return
    if (!typeOptionsFor(row).some((option) => option.value === targetType)) return
    row.type = targetType
  })
  clearSelection()
}

/** Deselects every row and resets the bulk type. */
function clearSelection() {
  selectedRows.value = []
  bulkTypeValue.value = ''
}

// Commit a rename in progress if the table goes away (tab switch, collapse, close).
onUnmounted(flushPendingRenames)

defineExpose({ flushPendingRenames })
</script>

<style scoped>
.parameters-tab-body {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

/* Row-state stripes, on the rows DataTable draws */
.filled-table :deep(.parameter-row--unresolved) {
  background-color: color-mix(in srgb, var(--p-yellow-500, #eab308) 14%, transparent);
}

/* Flat categories: a left-edge stripe only - no indentation, italics, arrows, or adjacency. A row
   is either a state (green) or an initialiser (purple, whether shared or exclusive, computed or
   plain); never both. */
.filled-table :deep(tr.parameter-row--state) {
  box-shadow: inset 3px 0 0 0 var(--p-green-500, #22c55e);
}

.filled-table :deep(tr.parameter-row--initialiser) {
  box-shadow: inset 3px 0 0 0 var(--p-purple-400, #a78bfa);
}

/* Unresolved/missing-value urgency always wins over the state/initialiser stripe colour. */
.filled-table :deep(tr.parameter-row--state.parameter-row--unresolved),
.filled-table :deep(tr.parameter-row--initialiser.parameter-row--unresolved) {
  background-color: color-mix(in srgb, var(--p-yellow-500, #eab308) 14%, transparent);
}

/* Selection checkboxes: the default is sized for forms, which is large in a dense table */
.filled-table :deep(.parameters-table) {
  --p-checkbox-width: 1rem;
  --p-checkbox-height: 1rem;
  --p-checkbox-icon-size: 0.625rem;
}

.text-muted { color: var(--p-text-muted-color); }

/* Parameters Tab Styles */
.toolbar-container {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  margin-bottom: 12px;
  background-color: var(--p-content-hover-background, rgba(0, 0, 0, 0.02));
  border: 1px solid var(--p-content-border-color);
  border-radius: 6px;
}

.toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-height: 1.75rem;
  padding-top: 8px;
  border-top: 1px solid var(--p-content-border-color);
}

.legend-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  margin-left: auto;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--dlg-fs-tiny);
  color: var(--p-text-muted-color);
}

.legend-swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

.legend-swatch--state {
  background-color: var(--p-green-500, #22c55e);
}

.legend-swatch--initialiser {
  background-color: var(--p-purple-400, #a78bfa);
}

.search-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.name-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.connection-flag {
  flex: 0 0 auto;
  font-size: 0.75rem;
  color: var(--p-text-muted-color, #64748b);
  cursor: help;
}

.connection-flag.pi-exclamation-triangle {
  color: var(--p-yellow-600, #ca8a04);
}

.shared-initialiser-badge {
  flex: 0 0 auto;
  font-size: var(--dlg-fs-tiny);
  cursor: help;
}

/* Read-only cell content in the same box as an input, so it lines up with the fields above and below it */
.cell-static {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 var(--p-inputtext-sm-padding-x, 0.625rem);
  border: 1px solid transparent;
  font-size: var(--dlg-fs-body);
}

.cell-static-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.units-flag {
  flex: 0 0 auto;
  font-size: 0.8rem;
  color: var(--p-yellow-600, #ca8a04);
  cursor: help;
}

/* Summary of what still needs attention in the table */
.issue-summary-label {
  font-size: var(--dlg-fs-tiny);
  color: var(--p-text-muted-color);
}

.issue-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font: inherit;
  font-size: var(--dlg-fs-tiny);
  color: var(--p-text-color);
  cursor: pointer;
  background-color: color-mix(in srgb, var(--chip-color) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--chip-color) 40%, transparent);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.issue-chip:hover {
  background-color: color-mix(in srgb, var(--chip-color) 26%, transparent);
}

.issue-chip:focus-visible {
  outline: 2px solid var(--chip-color);
  outline-offset: 1px;
}

/* On: the table is showing only these rows */
.issue-chip--active {
  font-weight: 600;
  background-color: color-mix(in srgb, var(--chip-color) 34%, transparent);
  border-color: var(--chip-color);
}

.issue-chip .pi {
  font-size: 0.75rem;
  color: var(--chip-color);
}

.issue-chip--units {
  --chip-color: var(--p-yellow-500, #eab308);
}

.issue-chip--unknown {
  --chip-color: var(--p-primary-color, #3b82f6);
}

/* A value export ignores, as something else supplies its variable: kept, but shown struck through */
.value-input--ignored {
  color: var(--p-text-muted-color, #64748b);
  text-decoration: line-through;
}

.search-group {
  flex-wrap: wrap;
}

.search-input-wrapper {
  position: relative;
}

.search-column { width: 130px; flex: 0 0 auto; }
.bulk-select { width: 180px; }
.derived-flag { margin-left: 0.35rem; font-size: 0.75rem; }
.bulk-label { font-size: var(--dlg-fs-small); color: var(--p-text-muted-color); white-space: nowrap; }
</style>
