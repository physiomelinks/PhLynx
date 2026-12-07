<template>
  <div class="plot-readout" :style="{ left: `${left}px`, top: `${top}px` }" aria-hidden="true">
    <div :class="headingClass">{{ heading }}</div>
    <div v-for="row in rows" :key="row.key" class="plot-readout-row">
      <slot name="swatch" :row="row"></slot>
      <span v-if="row.label" class="plot-readout-label">{{ row.label }}</span>
      <span v-if="row.run" class="plot-readout-run">{{ row.run }}</span>
      <span class="plot-readout-value">{{ row.value }}</span>
    </div>
  </div>
</template>

<script setup>
/**
 * A plot's readout: the x value under the cursor, then a row per line of its swatch (the `swatch` slot, given the
 * row), its name, its run and its value there.
 */
defineProps({
  // Where it goes in the plot's area, in pixels, as placeReadout gives it.
  left: { type: Number, required: true },
  top: { type: Number, required: true },
  // What the x value is, and the class of the line naming it.
  heading: { type: String, required: true },
  headingClass: { type: String, default: 'plot-readout-x' },
  // [{ key, label?, run?, value }]
  rows: { type: Array, required: true },
})
</script>

<style scoped>
.plot-readout {
  position: absolute;
  z-index: 1;
  min-width: 6rem;
  max-width: 150px;
  padding: 4px 8px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 6px;
  background: color-mix(in srgb, var(--p-content-background) 92%, transparent);
  box-shadow: 0 2px 6px color-mix(in srgb, var(--p-text-color) 12%, transparent);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.plot-readout-x,
.plot-readout-time {
  color: var(--p-text-muted-color);
}

.plot-readout-row {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--p-text-color);
}

.plot-readout-label {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--p-text-muted-color);
}

.plot-readout-run {
  flex-shrink: 0;
  color: var(--p-text-muted-color);
}

.plot-readout-value {
  margin-left: auto;
  font-weight: 600;
}
</style>
