<template>
  <Dialog
    :visible="modelValue"
    :header="header"
    modal
    :draggable="false"
    :style="{ width }"
    :appendTo="'body'"
    @update:visible="(visible) => !visible && handleCancel()"
    @mousedown.stop
    @wheel.stop
  >
    <slot />

    <template #footer>
      <div class="dialog-footer">
        <Button label="Cancel" text @click="handleCancel" />
        <Button label="Save" :disabled="saveDisabled" @click="emit('save')" />
      </div>
    </template>
  </Dialog>
</template>

<script setup>
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'

/**
 * The frame of a dialog that asks how a save goes: a header, the asking dialog's form, and Cancel and Save. Save
 * only reports `save`, leaving the answer and the closing to the asking dialog; Cancel, Escape and the close button
 * report `cancel` and close it. Forms laid out with the `choice-*` classes share their look.
 */
defineProps({
  modelValue: { type: Boolean, default: false },
  header: { type: String, required: true },
  /** The dialog's CSS width. */
  width: { type: String, default: '440px' },
  saveDisabled: { type: Boolean, default: false },
})

const emit = defineEmits(['update:modelValue', 'save', 'cancel'])

function handleCancel() {
  emit('cancel')
  emit('update:modelValue', false)
}
</script>

<style scoped>
:slotted(.choice-form) {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

:slotted(.choice-message) {
  margin: 0;
  color: var(--p-text-muted-color);
}

:slotted(.choice-option) {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}

:slotted(.choice-option label) {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}

:slotted(.hint-text) {
  color: var(--p-text-muted-color);
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.75rem;
}
</style>
