<template>
  <Dialog
    v-model:visible="visible"
    modal
    :dismissableMask="true"
    :header="`Preview: ${moduleRefLabel(moduleData?.moduleRef)}`"
    :style="{ width: '800px' }"
    :appendTo="'body'"
  >
    <Tabs v-if="moduleData" v-model:value="activeTab" class="w-full">
      <TabList>
        <Tab value="variables">Variables &amp; Units</Tab>
        <Tab value="ports">Ports</Tab>
        <Tab v-if="moduleData.parameters" value="parameters">Parameters: {{ moduleData.parameters.ref }}</Tab>
      </TabList>
      <TabPanels>
        <TabPanel value="variables">
          <DataTable :value="moduleData?.variables" :scrollable="true" scrollHeight="400px" stripedRows>
            <Column field="name" header="Name" style="width: 180px" />
            <Column field="units" header="Units" style="width: 150px" />
            <Column field="access" header="Accessibility" />
            <Column header="Type">
              <template #body="slotProps">
                <Tag>{{ slotProps.data.type }}</Tag>
              </template>
            </Column>
          </DataTable>
        </TabPanel>

        <TabPanel value="ports">
          <DataTable
            :value="moduleData?.ports"
            :scrollable="true"
            scrollHeight="400px"
            stripedRows
            :sortField="'access'"
            :sortOrder="1"
          >
            <Column field="portType" header="Type" style="width: 200px" sortable>
              <template #body="slotProps">
                <strong>{{ slotProps.data.portType }}</strong>
              </template>
            </Column>

            <Column field="variables" header="Port Variable(s)">
              <template #body="slotProps">
                <div v-if="slotProps.data.variables && slotProps.data.variables.length" class="flex flex-wrap gap-1">
                  <MultiportChip v-for="v in slotProps.data.variables" :key="v" :port="slotProps.data" :name="v" />
                </div>
                <span v-else class="text-slate-500">-</span>
              </template>
            </Column>

          </DataTable>
        </TabPanel>

        <TabPanel v-if="moduleData.parameters" value="parameters">
          <p class="preview-source">From {{ moduleData.parameters.file }}</p>
          <DataTable :value="moduleData.parameters.rows" :scrollable="true" scrollHeight="400px" stripedRows>
            <Column field="name" header="Name" style="width: 180px" />
            <Column header="Value" style="width: 160px">
              <template #body="slotProps">
                <span v-if="slotProps.data.value !== null">{{ slotProps.data.value }}</span>
                <span v-else class="preview-missing">needs a value</span>
              </template>
            </Column>
            <Column field="units" header="Units" style="width: 150px" />
            <Column header="Kind">
              <template #body="slotProps">
                <Tag :severity="slotProps.data.kind === 'global' ? 'info' : 'secondary'">{{ slotProps.data.kind }}</Tag>
              </template>
            </Column>
          </DataTable>
        </TabPanel>
      </TabPanels>
    </Tabs>

    <template #footer>
      <Button label="Close" severity="secondary" text @click="visible = false" />
    </template>
  </Dialog>
</template>

<script setup>
import { ref, watch } from 'vue'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Dialog from 'primevue/dialog'
import Tab from 'primevue/tab'
import TabList from 'primevue/tablist'
import TabPanel from 'primevue/tabpanel'
import TabPanels from 'primevue/tabpanels'
import Tabs from 'primevue/tabs'
import Tag from 'primevue/tag'
import MultiportChip from '../MultiportChip.vue'
import { moduleRefLabel } from '../../utils/namespaces'

const visible = defineModel({ type: Boolean, default: false })

defineProps({
  moduleData: Object, // { moduleRef, variables, ports, parameters: {ref, file, rows}|null }
})

const activeTab = ref('variables')

watch(visible, (newVal) => {
  if (newVal) {
    activeTab.value = 'variables'
  }
})
</script>

<style scoped>
.preview-source {
  margin: 0 0 0.5rem;
  font-size: 0.85rem;
  color: var(--p-text-muted-color);
}

.preview-missing {
  font-style: italic;
  color: var(--p-text-muted-color);
}
</style>
