<template>
  <a v-ripple class="p-menuitem-link" v-bind="action">
    <AppIcon :icon="item.icon" tag="span" class="p-menuitem-icon" />
    <span class="p-menuitem-text">{{ item.label }}</span>
  </a>
</template>

<script setup>
import AppIcon from './AppIcon.vue'

/** A SplitButton menu item drawn with its icon, which may be a PrimeIcons class or an icon component. */
defineProps({
  /** The menu item. */
  item: { type: Object, required: true },
  /** The menu's `props.action` for the item, which carries its click handling. */
  action: { type: Object, default: () => ({}) },
})
</script>
