<template>
  <figcaption class="plot-head">
    <span class="plot-title"
      ><slot>{{ title }}</slot></span
    >
    <!-- The values' unit, here rather than as a rotated axis title, which takes a column of the chart. -->
    <span class="plot-unit">{{ unit }}</span>
  </figcaption>
</template>

<script setup>
/**
 * A plot's heading: its title, cut short with an ellipsis, and its values' unit at the right.
 */
defineProps({
  // The title, unless the slot gives it.
  title: { type: String, default: '' },
  unit: { type: String, default: '' },
})
</script>

<style scoped>
.plot-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.plot-title {
  min-width: 0;
  /* Clip rather than hide, so tabbing to a cut-off name can't scroll the title. */
  overflow: clip;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: var(--dlg-fs-small, 0.8125rem);
  font-weight: 600;
  color: var(--p-text-color);
}

.plot-unit {
  flex-shrink: 0;
  font-size: 0.75rem;
  color: var(--p-text-muted-color);
}
</style>
