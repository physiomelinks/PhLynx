<template>
  <!-- As the light/dark switch does, its handle shows the mode: the whole model, or the selection. -->
  <ToggleSwitch v-model="isWholeModel">
    <template #handle="{ checked }">
      <i :class="['pi', checked ? 'pi-sitemap' : 'pi-box']" class="scope-icon" aria-hidden="true"></i>
    </template>
  </ToggleSwitch>
</template>

<script setup>
import ToggleSwitch from 'primevue/toggleswitch'

/** The switch between simulating the whole model, on, and the selection, off. Attributes go to the switch. */
const isWholeModel = defineModel({ type: Boolean, default: false })
</script>

<style scoped>
.scope-icon {
  font-size: 0.7rem;
}
</style>
