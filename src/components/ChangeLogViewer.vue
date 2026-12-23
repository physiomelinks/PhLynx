<template>
  <div class="changelog-content">
    <div class="markdown-body" v-html="html"></div>
  </div>
</template>

<script setup>
import MarkdownIt from 'markdown-it'

import { externalLinks } from '../utils/markdown'

// The repo's own changelog, so its HTML is trusted.
const md = new MarkdownIt({html: true, typographer: true}).use(externalLinks)

const changelog = import.meta.glob('../../docs/reference/change-log.md', { 
  query: '?raw', 
  eager: true,
  import: 'default' 
})

const html = md.render(changelog['../../docs/reference/change-log.md'])
</script>

<style scoped>
.changelog-container {
  max-height: 400px;
  overflow-y: auto;
  padding: 10px;
  background-color: var(--p-content-background, var(--surface-card, #ffffff));
  border: none; 
  border-radius: 4px;
}

.changelog-content {
  max-height: 500px;
  overflow-y: auto;
  padding: 10px;
  background-color: var(--p-content-background, var(--surface-card, #ffffff));
  border: none;
  border-radius: 4px;
  color: var(--p-text-color, var(--text-color, #1f2937));
}

.changelog-entry {
  margin-bottom: 30px;
}

.divider {
  margin-top: 30px;
  border-bottom: 1px solid var(--p-content-border-color, var(--surface-border, #e5e7eb));
}

.version-badge {
  display: inline-block;
  padding: 4px 8px;
  border-radius: 4px;
  font-weight: bold;
  font-size: 0.8rem;
  margin-bottom: 10px;
}

.version-badge.latest {
  background-color: color-mix(in srgb, var(--p-warn-color, var(--warning-color, #f59e0b)) 15%, transparent);
  color: var(--p-warn-color, var(--warning-color, #f59e0b));
  border: 1px solid color-mix(in srgb, var(--p-warn-color, var(--warning-color, #f59e0b)) 35%, transparent);
}

/* Scoped styling for Markdown content */
:deep(.markdown-body) {
  color: var(--p-text-color, var(--text-color, #1f2937));
}

:deep(.markdown-body h1) { font-size: 1.4rem; margin-bottom: 0.5rem; border-bottom: none; }
:deep(.markdown-body h2) { font-size: 1.2rem; margin-top: 1rem; }
:deep(.markdown-body ul) { padding-left: 20px; margin: 10px 0; }
:deep(.markdown-body li) { margin-bottom: 4px; }

:deep(.markdown-body a) {
  color: var(--p-primary-color, var(--primary-color, #3b82f6));
  text-decoration: none;
}

/* Contributor tiles are styled in assets/changelog-contributors.css. */
:deep(.markdown-body a:not(.changelog-contributor):hover) {
  text-decoration: underline;
}
</style>
