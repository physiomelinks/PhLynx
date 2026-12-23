<template>
  <template v-for="(part, i) in parts" :key="i">
    <mark v-if="part.match" class="docs-search-mark">{{ part.text }}</mark>
    <template v-else>{{ part.text }}</template>
  </template>
</template>

<script setup>
/** Text with the parts a docs search matched marked, as the search's snippets and headings give it. */
defineProps({
  /** The text in order, each part marked where `match` is true. */
  parts: { type: Array, required: true },
})
</script>
