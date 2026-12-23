<template>
  <div class="add-from-search">
    <VariablePathPicker
      ref="picker"
      :index="index"
      :filter="filter"
      :describe="describe"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      @pick="(entry) => emit('pick', entry)"
    />
    <Button
      icon="pi pi-times"
      text
      rounded
      size="small"
      severity="secondary"
      :aria-label="closeLabel"
      @click="emit('close')"
    />
  </div>
</template>

<script setup>
/**
 * The search a list shows in place of its Add button: a VariablePathPicker with a button that closes it. The list
 * opens it, then calls `focus` once it shows, and closes it on `close`.
 */
import { ref } from 'vue'

import Button from 'primevue/button'

import VariablePathPicker from './VariablePathPicker.vue'

defineProps({
  // As VariablePathPicker's; undefined keeps its defaults.
  index: { type: Array, required: true },
  filter: { type: Function, default: undefined },
  describe: { type: Function, default: undefined },
  placeholder: { type: String, default: undefined },
  ariaLabel: { type: String, default: undefined },
  closeLabel: { type: String, required: true },
})
const emit = defineEmits(['pick', 'close'])

const picker = ref(null)

defineExpose({ focus: () => picker.value?.focus() })
</script>

<style scoped>
.add-from-search {
  display: flex;
  align-items: center;
  gap: 4px;
}

.add-from-search > :first-child {
  flex: 1;
  min-width: 0;
}
</style>
