<template>
  <component :is="icon" v-if="typeof icon !== 'string'" />
  <component :is="tag" v-else :class="icon" />
</template>

<script setup>
/**
 * An icon given either as a PrimeIcons class string, drawn on an element of its own, or as an icon component.
 * Classes and other attributes go to whichever is drawn.
 */
defineProps({
  /** Such as 'pi pi-save', or an icon component. */
  icon: { type: [String, Object, Function], required: true },
  /** The element a class string is drawn on. */
  tag: { type: String, default: 'i' },
})
</script>
