<template>
  <div class="ports-tab-body">
    <Message v-if="incompletePortMessage" class="ports-header" severity="error" size="small" variant="simple">
      {{ incompletePortMessage }}
    </Message>
    <Message
      v-if="hasHiddenManualPorts"
      class="ports-header"
      severity="secondary"
      size="small"
      variant="simple"
      data-test="manual-ports-hidden"
    >
      Annotation ports take over: manual ports are kept and editable here, but hidden on the canvas and not used for new
      connections. Connections already made through them still export.
    </Message>

    <div v-if="editablePorts.length" class="filled-table">
      <DataTable
        ref="portsTableRef"
        :value="editablePorts"
        size="small"
        stripedRows
        scrollable
        scrollHeight="flex"
        tableStyle="min-width: 580px"
        :rowClass="portRowClass"
      >
        <Column header="Type" style="width: 140px">
          <template #body="slotProps">
            <!-- An annotated port's type, mode and meaning come from its annotation -->
            <span
              class="port-type-cell"
              :title="isAnnotatedPort(slotProps.data) ? fromAnnotationTitle(slotProps.data) : undefined"
            >
              <Select
                v-model="slotProps.data.portType"
                :options="PORT_TYPE_OPTIONS"
                optionLabel="label"
                optionValue="value"
                size="small"
                class="w-full"
                :disabled="isAnnotatedPort(slotProps.data)"
              />
            </span>
          </template>
        </Column>

        <Column header="Label" style="min-width: 220px">
          <template #body="slotProps">
            <div class="flex items-center gap-2">
              <!-- Whether the port is connected, as the edge dialog shows it -->
              <span
                :class="[
                  'port-status',
                  connectionsOf(slotProps.data).length ? 'port-status--connected' : 'port-status--free',
                ]"
                v-tooltip.top="portStatus(slotProps.data)"
              ></span>
              <AnnotationChips
                v-if="isAnnotatedPort(slotProps.data)"
                :annotation="slotProps.data.annotation"
                :quantity="quantityOf(slotProps.data)"
                :variable="slotProps.data.variables?.[0] ?? ''"
                :is-placed="isPlaced"
              />
              <InputText
                v-else
                v-model="slotProps.data.label"
                :invalid="isPortFlagged(slotProps.data) && !slotProps.data.label?.trim()"
                placeholder="Enter label"
                size="small"
                class="w-full"
              />
              <i
                v-if="isHiddenPort(slotProps.data, editablePorts)"
                class="pi pi-eye-slash port-hidden-note"
                data-test="hidden-port"
                aria-label="Hidden on the canvas"
                v-tooltip.top="'Hidden on the canvas while this instance has annotation ports'"
              ></i>
            </div>
          </template>
        </Column>

        <!-- One connection with every variable None, or several with each True, Sum or Multiply;
             and whether a connection ending here couples no other ports (only_one_port) -->
        <Column header="Mode" style="width: 7rem">
          <template #body="slotProps">
            <div class="flex items-center">
              <Button
                text
                rounded
                size="small"
                :severity="isMultiport(slotProps.data) ? undefined : 'secondary'"
                :aria-pressed="isMultiport(slotProps.data)"
                aria-label="Multiport"
                :title="
                  isAnnotatedPort(slotProps.data)
                    ? fromAnnotationTitle(slotProps.data)
                    : isMultiport(slotProps.data)
                      ? 'Multiport: takes several connections'
                      : 'Basicport: takes one connection'
                "
                :disabled="isAnnotatedPort(slotProps.data)"
                @click="setMultiport(slotProps.data, !isMultiport(slotProps.data))"
              >
                <template #icon>
                  <MultiportIcon v-if="isMultiport(slotProps.data)" />
                  <BasicportIcon v-else />
                </template>
              </Button>
              <Button
                v-if="canBeOnlyPort(slotProps.data)"
                icon="pi pi-stop-circle"
                text
                rounded
                size="small"
                data-test="only-one-port"
                :severity="slotProps.data.onlyOnePort ? undefined : 'secondary'"
                :aria-pressed="!!slotProps.data.onlyOnePort"
                aria-label="Only port"
                :title="
                  slotProps.data.onlyOnePort
                    ? 'Only port: a connection coupled through this port couples no other ports of these two instances'
                    : 'A connection through this port also couples the instances\' other matching ports. Click to make it the only one'
                "
                @click="setOnlyOnePort(slotProps.data, !slotProps.data.onlyOnePort)"
              />
            </div>
          </template>
        </Column>

        <Column header="Variables" style="min-width: 200px">
          <template #body="slotProps">
            <!-- A side-car port's variable is the annotated one; a mirrored copy's is picked here -->
            <PortVariableChips
              v-if="isAnnotatedPort(slotProps.data) && !isMirroredPort(slotProps.data)"
              :port="slotProps.data"
              locked
            />
            <PortVariableSelect
              v-else
              :port="slotProps.data"
              :options="rows"
              :flagged="isPortFlagged(slotProps.data)"
              :locked="isAnnotatedPort(slotProps.data)"
              class="w-full"
            />
          </template>
        </Column>

        <!-- Frozen, so the delete button stays in view when the table scrolls sideways -->
        <Column frozen alignFrozen="right" style="width: 3rem">
          <template #body="slotProps">
            <Button
              icon="pi pi-trash"
              severity="danger"
              rounded
              text
              size="small"
              aria-label="Delete port"
              title="Delete port"
              @click="deletePort(editablePorts.indexOf(slotProps.data))"
            />
          </template>
        </Column>
      </DataTable>
    </div>
    <Button
      v-if="editablePorts.length"
      class="add-port-row"
      icon="pi pi-plus"
      label="Add port"
      severity="secondary"
      size="small"
      text
      @click="addPort"
    />
    <div v-if="editablePorts.length" class="ports-key">
      <span class="port-key-item"><span class="port-status port-status--connected"></span>Connected</span>
      <span class="port-key-item"><span class="port-status port-status--free"></span>Available</span>
      <MultiportKey />
    </div>
    <div v-else class="empty-state">
      <span>No ports defined for this instance.</span>
      <Button icon="pi pi-plus" label="Add Port" severity="success" size="small" rounded outlined @click="addPort" />
    </div>
  </div>
</template>

<script setup>
/**
 * The instance editor's Ports tab: the instance's ports as edited, which it edits in place, as its cells do.
 */
import { computed, nextTick, ref, toRef } from 'vue'

import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Select from 'primevue/select'

import AnnotationChips from './AnnotationChips.vue'
import MultiportKey from './MultiportKey.vue'
import PortVariableChips from './PortVariableChips.vue'
import PortVariableSelect from './PortVariableSelect.vue'
import BasicportIcon from './icons/BasicportIcon.vue'
import MultiportIcon from './icons/MultiportIcon.vue'

import { fromAnnotationTitle } from '../services/annotations/display'
import { PORT_TYPE_OPTIONS } from '../utils/constants'
import { canBeOnlyPort, isMultiport, setMultiport, setOnlyOnePort } from '../utils/multiport'
import { describeIncompletePorts, isIncompletePort, isMissingFactor } from '../utils/portChecks'
import { isAnnotatedPort, isHiddenPort, isMirroredPort } from '../utils/portIdentity'

const props = defineProps({
  /** The editable ports, which rows added and deleted here go into and out of. */
  ports: { type: Array, required: true },
  /** The parameter rows, whose variables a port can carry. */
  rows: { type: Array, default: () => [] },
  /** The ports the last save rejected; only these are flagged. */
  flagged: { type: Set, required: true },
  /** The names of the modules a port is connected to. */
  connectionsOf: { type: Function, required: true },
  /** An annotated port's quantity, for its chips' detail. */
  quantityOf: { type: Function, required: true },
  /** Whether the instance is placed, so its annotated ports' places are known. */
  isPlaced: { type: Boolean, default: false },
})

const editablePorts = toRef(props, 'ports')
const flaggedPorts = toRef(props, 'flagged')

const portsTableRef = ref(null)

const isPortFlagged = (port) => flaggedPorts.value.has(port)

const portStatus = (port) => {
  const names = props.connectionsOf(port)
  return names.length ? `Connected to ${names.join(', ')}` : 'Not connected'
}

const incompletePortMessage = computed(() =>
  describeIncompletePorts(editablePorts.value.filter((port) => isPortFlagged(port) && isIncompletePort(port))),
)

/** Whether annotation ports hide some manual ones on the canvas (see activePorts). */
const hasHiddenManualPorts = computed(() => editablePorts.value.some((port) => isHiddenPort(port, editablePorts.value)))

const portRowClass = (port) =>
  isPortFlagged(port) && (isIncompletePort(port) || isMissingFactor(port)) ? 'port-row--invalid' : ''

async function addPort() {
  editablePorts.value.push({
    portType: 'general_ports',
    variables: [],
    label: '',
    multiportType: 'None',
    multiplyFactor: 1,
  })
  // Bring the new row into view; it's added at the bottom of the table.
  await nextTick()
  const scroller = portsTableRef.value?.$el?.querySelector('.p-datatable-table-container')
  if (scroller) scroller.scrollTop = scroller.scrollHeight
}

function deletePort(index) {
  editablePorts.value.splice(index, 1)
}
</script>

<style scoped>
.ports-tab-body {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.ports-header {
  margin-bottom: 8px;
  flex-shrink: 0;
}

.port-hidden-note {
  color: var(--p-text-muted-color);
  font-size: 12px;
}

.port-type-cell {
  display: block;
}

/* A port's connection state, coloured as in the edge dialog's legend */
.port-status {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--p-text-muted-color);
}

.port-status--connected {
  background: var(--p-primary-color);
}

.ports-key {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 6px 4px 0;
}

.port-key-item {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--p-text-muted-color);
}

.add-port-row {
  flex-shrink: 0;
  justify-content: center;
  width: 100%;
  margin-top: 8px;
  border: 1px dashed var(--p-content-border-color);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: var(--p-text-muted-color);
  font-size: var(--dlg-fs-small);
  margin-top: 16px;
}
</style>
