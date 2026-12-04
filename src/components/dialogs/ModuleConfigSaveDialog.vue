<template>
  <ChoiceDialog
    :model-value="modelValue"
    header="Save Module Config"
    @update:model-value="(visible) => emit('update:modelValue', visible)"
    @save="handleConfirm"
    @cancel="emit('cancel')"
  >
    <form class="choice-form" @submit.prevent="handleConfirm">
      <p class="choice-message">
        This instance's ports or variables no longer match <strong>{{ moduleRefLabel(matchRef || moduleRef) }}</strong>.
      </p>

      <div v-if="canUpdate" class="choice-option">
        <RadioButton v-model="choice" input-id="module-config-update" value="update" />
        <label for="module-config-update">
          Overwrite {{ moduleRefLabel(moduleRef) }}
          <small class="hint-text">{{ updateHint }}</small>
        </label>
      </div>
      <p v-else class="choice-message">Its math differs from {{ moduleRefLabel(moduleRef) }}'s, so it needs a config of its own.</p>

      <div class="choice-option">
        <RadioButton v-if="canUpdate" v-model="choice" input-id="module-config-new" value="new" />
        <label for="module-config-new">
          Create new config
          <small class="hint-text">Only this instance moves to it, as {{ newRef }}.</small>
        </label>
      </div>
    </form>
  </ChoiceDialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

import RadioButton from 'primevue/radiobutton'

import ChoiceDialog from './ChoiceDialog.vue'
import { moduleRefLabel } from '../../utils/namespaces'
import { plural } from '../../utils/text'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** The instance's module, `<type>:<subtype>`. */
  moduleRef: { type: String, required: true },
  /** The module the instance no longer matches, when not moduleRef (math saved as a new component). */
  matchRef: { type: String, default: '' },
  /** How many other instances use the module. */
  otherCount: { type: Number, default: 0 },
  /** Whether the module can take this instance's config; false when its math differs from the others'. */
  canUpdate: { type: Boolean, default: true },
  /** The ref a new config takes, `<type>:<instance name>` (see configOwnership's newConfigRef). */
  newRef: { type: String, required: true },
})

const emit = defineEmits(['update:modelValue', 'confirm', 'cancel'])

const choice = ref('new')

const updateHint = computed(() => {
  const count = props.otherCount
  if (count === 0) return 'No other instances use it; instances added from it later take the change.'
  return `Also changes the ${plural(count, 'other instance')} using it, keeping their values.`
})

watch(
  () => props.modelValue,
  (isVisible) => {
    if (isVisible) choice.value = 'new'
  },
  { immediate: true }
)

function handleConfirm() {
  emit('confirm', choice.value === 'new' ? { action: 'new', moduleRef: props.newRef } : { action: 'update' })
  emit('update:modelValue', false)
}
</script>
