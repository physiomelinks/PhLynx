<template>
  <IconField class="search-field">
    <InputIcon class="pi pi-search" />
    <!-- Listeners such as @keydown and @input go to the input. -->
    <InputText
      ref="inputRef"
      v-model="model"
      v-bind="$attrs"
      class="w-full"
      :aria-label="label"
      @focus="isFocused = true"
      @blur="isFocused = false"
    />
    <div v-if="hint && !model && !isFocused" class="search-placeholder">
      <span>Type</span>
      <kbd>{{ shortcut }}</kbd>
      <span>to search</span>
    </div>
    <InputIcon v-if="model" class="search-clear-input pi pi-times-circle" @click="emit('clear')" />
  </IconField>
</template>

<script setup>
/**
 * The app's search box: a search icon, a hint naming the shortcut that focuses it while it is empty (unless `hint`
 * is false, for boxes with a placeholder instead), and a clear button once it has text. The unscoped styles below also style the result dropdowns the
 * views put beneath it.
 */
import { ref } from 'vue'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import InputText from 'primevue/inputtext'

defineOptions({ inheritAttrs: false })

defineProps({
  /** The key the hint names. */
  shortcut: { type: String, default: '/' },
  label: { type: String, default: 'Search' },
  /** Whether to show the shortcut hint while the box is empty. */
  hint: { type: Boolean, default: true },
})

const emit = defineEmits(['clear'])
const model = defineModel({ type: String, default: '' })

const inputRef = ref(null)
const isFocused = ref(false)

/** Focuses the box and selects its text, so typing replaces the last query. */
function focus() {
  const input = inputRef.value?.$el
  input?.focus()
  input?.select()
}

function blur() {
  inputRef.value?.$el?.blur()
}

defineExpose({ focus, blur })
</script>

<style>
.search-field {
  position: relative;
}

.search-placeholder {
  position: absolute;
  left: 2.5rem;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: 0.3rem;
  color: #8b949e;
  font-size: 0.875rem;
  pointer-events: none;
  white-space: nowrap;
}

.search-placeholder kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.2rem;
  height: 1.25rem;
  padding: 0 0.25rem;
  border: 1px solid #d0d7de;
  border-radius: 4px;
  background: #f6f8fa;
  color: #57606a;
  font-family: inherit;
  font-size: 0.75rem;
  line-height: 1;
  box-shadow: 0 1px 0 rgba(27, 31, 36, 0.04);
}

.search-clear-input {
  cursor: pointer;
}

.search-clear-input:hover {
  color: var(--p-text-color);
}
</style>
