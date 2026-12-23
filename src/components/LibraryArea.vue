<template>
  <div class="mlc" :class="{ 'is-dragging': isDragging }">

    <!-- Sticky search -->
    <div class="mlc__search">
      <SearchField
        v-model="filterText"
        :hint="false"
        label="Search the library"
        placeholder="Search Library…"
        size="small"
        @clear="filterText = ''"
      />
    </div>

    <!-- Collections -->
    <div ref="scrollEl" class="mlc__scroll">
      <template v-if="filteredCollections.length > 0">
        <div
          v-for="collection in filteredCollections"
          :key="collection.componentFile"
          class="mlc__group"
        >
          <!-- Group header -->
          <button
            class="mlc__group-header"
            :class="{ 'is-open': activeCollapseNames.includes(collection.componentFile) }"
            @click="toggleGroup(collection)"
          >
            <i class="pi pi-chevron-right mlc__group-chevron" />
            <span class="mlc__group-name" :title="collection.componentFile">
              <span class="mlc__group-name-text">{{ collection.label }}</span>
              <span
                v-if="collection.namespace"
                class="mlc__group-namespace"
                :class="{ 'mlc__group-namespace--action': !selectable }"
                :role="selectable ? undefined : 'button'"
                :tabindex="selectable ? undefined : 0"
                :aria-label="selectable ? undefined : `Rename namespace ${collection.namespace}`"
                v-hint.top="selectable ? '' : 'Rename namespace'"
                @click="onNamespaceClick($event, collection.namespace)"
                @keydown.enter.prevent="onNamespaceClick($event, collection.namespace)"
              >{{ collection.namespace }}</span>
            </span>
            <Tag 
              severity="secondary" 
              rounded 
              class="mlc__group-count"
              :value="collection.cards.length"
            />
          </button>

          <!-- Module cards -->
          <transition name="slide">
            <!-- v-if, not v-show: a large library mounted every card of every collapsed group. -->
            <div v-if="activeCollapseNames.includes(collection.componentFile)" class="mlc__group-body">
              <template v-for="card in collection.cards" :key="card.cardKey">
              <!-- A catalogue card until one of its versions is in the library. -->
              <div
                v-if="!card.modules.length"
                class="mlc__card mlc__card--pending"
                :data-module-type="card.componentName"
              >
                <div class="mlc__card-inner">
                  <div class="mlc__card-body">
                    <div class="mlc__card-header">
                      <span class="mlc__card-name">{{ card.label }}</span>
                      <div class="mlc__card-actions">
                        <Tag severity="info" rounded class="mlc__badge" :value="plural(card.versions?.length, 'module')" />
                      </div>
                    </div>
                    <span class="mlc__row-label">
                      <i v-if="isFetching(card)" class="pi pi-spinner pi-spin" aria-hidden="true" />
                      {{ isFetching(card) ? 'Fetching…' : "Not fetched: open the group again to retry" }}
                    </span>
                  </div>
                </div>
              </div>
              <div
                v-else
                class="mlc__card"
                :class="{
                  'mlc__card--selectable': selectable,
                  'mlc__card--stub': activeModule(card).isStub,
                  'mlc__card--draggable': !selectable && !activeModule(card).isStub,
                }"
                :draggable="!selectable && !activeModule(card).isStub"
                @dragstart="handleDragStart($event, activeModule(card))"
                @dragend="handleDragEnd"
                @click="selectable && !activeModule(card).isStub && handleSelect(activeModule(card))"
              >
                <div class="mlc__card-inner">
                  <div class="mlc__card-body">
                    <!-- Name + actions row -->
                    <div class="mlc__card-header">
                      <Button
                        v-if="![GHOST_MODULE_REF, NEW_MODULE_REF].includes(activeModule(card).moduleRef)"
                        icon="pi pi-times scale-60"
                        severity="secondary"
                        text
                        rounded
                        class="mlc__preview-btn mlc__remove-btn"
                        :aria-label="`Remove ${card.label}`"
                        v-hint.top="'Remove module'"
                        @click.stop="deleteModule(activeModule(card))"
                      />
                      <span class="mlc__card-name">{{ card.label }}</span>
                      <div class="mlc__card-actions">
                        <Tag
                          severity="info"
                          rounded
                          class="mlc__badge"
                          :value="plural(card.modules?.length, 'module')"
                        />
                        
                        <Button
                          v-if="activeModule(card).moduleRef"
                          icon="pi pi-eye"
                          severity="secondary"
                          text
                          rounded
                          size="small"
                          class="mlc__preview-btn"
                          :aria-label="`Preview the configuration of ${card.label}`"
                          v-hint.top="'Preview configuration'"
                          @click.stop="openPreview(activeModule(card))"
                        />
                      </div>
                    </div>

                    <!-- Subtype selector - switches which module this card currently represents -->
                    <div
                      class="mlc__config-row"
                      @click.stop
                    >
                      <span class="mlc__row-label">Config</span>
                      <Select
                        :modelValue="moduleIndex(card)"
                        @update:modelValue="(val) => selectedModuleIndex[card.cardKey] = val"
                        :options="card.modules.map((m, idx) => ({ label: m.versionLabel ?? moduleRefLabel(m.moduleRef, { withNamespace: false }), value: idx }))"
                        optionLabel="label"
                        optionValue="value"
                        size="small"
                        class="mlc__config-select"
                      />
                    </div>

                    <!-- Parameter set selector - None or one of the math's sets, following the config's default until one is chosen -->
                    <div
                      v-if="!selectable && parameterSets(activeModule(card)).length"
                      class="mlc__config-row"
                      @click.stop
                    >
                      <span class="mlc__row-label">Parameters</span>
                      <Select
                        :modelValue="chosenParameterRef(activeModule(card))"
                        @update:modelValue="(ref) => selectedParameterRefs[activeModule(card).moduleRef] = ref"
                        :options="cardParameterSetOptions(parameterSets(activeModule(card)), activeModule(card).defaultParameterisation)"
                        optionLabel="label"
                        optionValue="value"
                        size="small"
                        class="mlc__config-select"
                        aria-label="Parameter set"
                      />
                    </div>

                    <!-- Config selector - configs belonging to whichever module is currently active -->
                    <div
                      v-if="!selectable && activeModule(card).configs && activeModule(card).configs.length > 1"
                      class="mlc__config-row"
                      @click.stop
                    >
                      <Select
                        v-model="selectedConfigs[activeModule(card).moduleRef]"
                        :options="activeModule(card).configs.map((config, index) => ({
                          label: configLabel(config) || `Config ${index + 1}`,
                          value: index
                        }))"
                        optionLabel="label"
                        optionValue="value"
                        size="small"
                        class="mlc__config-select"
                      />
                    </div>
                  </div>
                </div>
              </div>
              </template>
            </div>
          </transition>
        </div>
      </template>

      <!-- Empty state -->
      <div v-else class="mlc__empty">
        <i class="pi pi-inbox mlc__empty-icon" />
        <p class="mlc__empty-text">
          {{ filterText ? `No modules match '${filterText}'` : 'No modules found' }}
        </p>
      </div>
    </div>

    <ModulePreviewDialog v-model="showPreview" :module-data="previewTarget" />
  </div>
</template>

<script setup>
import { computed, ref, reactive, onMounted, onUnmounted, watch } from 'vue'

// PrimeVue Imports
import SearchField from './SearchField.vue'
import Tag from 'primevue/tag'
import Button from 'primevue/button'
import Select from 'primevue/select'

import { useLibraryStore } from '../stores/libraryStore'
import { useModuleCatalogueStore } from '../stores/moduleCatalogueStore'
import { catalogueGroups, unclaimedGroups } from '../services/library/catalogueTree'
import { useFlowHistoryStore } from '../stores/historyStore.js'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import {
  cardParameterSetOptions,
  NO_PARAMETER_SET,
  parameterSetRows,
  pickedRef,
  preferredModuleIndex,
} from '../utils/parameters/sets'
import { useLibraryDrag } from '../composables/useDnD'
import ModulePreviewDialog from './dialogs/ModulePreviewDialog.vue'
import { GHOST_MODULE_REF, NEW_MODULE_REF } from '../utils/constants.js'
import { moduleRefLabel } from '../utils/namespaces'
import { useNamespaceRename } from '../composables/useNamespaceRename'
import { plural } from '../utils/text'

const props = defineProps({
  selectable: { type: Boolean, default: false },
})

const emit = defineEmits(['select'])

const store = useLibraryStore()
const catalogue = useModuleCatalogueStore()
const history = useFlowHistoryStore()
const defaultParameters = useDefaultParametersStore()

const { onDragStart } = useLibraryDrag()
const { renameNamespace } = useNamespaceRename()

const filterText = ref('')
const activeCollapseNames = ref([])
const selectedModuleIndex = reactive({})
const selectedConfigs = reactive({})
/** moduleRef -> the parameter set chosen for it; one not chosen follows the config's default. */
const selectedParameterRefs = reactive({})
const showPreview = ref(false)
const previewTarget = ref(null)
const isDragging = ref(false)
const scrollEl = ref(null)

function blockScroll(e) {
  if (isDragging.value) e.preventDefault()
}

onMounted(() => {
  scrollEl.value?.addEventListener('wheel', blockScroll, { passive: false })
})

onUnmounted(() => {
  scrollEl.value?.removeEventListener('wheel', blockScroll)
})

// ─── Filtering ────────────────────────────────────────────────────────────────

// Filters a moment after typing stops, so a large library isn't re-filtered and re-rendered on every keystroke.
const FILTER_DEBOUNCE_MS = 150
const appliedFilterText = ref('')
let filterTimeout = null

watch(filterText, (text) => {
  clearTimeout(filterTimeout)
  if (!text) {
    appliedFilterText.value = ''
    return
  }
  filterTimeout = setTimeout(() => {
    appliedFilterText.value = text
  }, FILTER_DEBOUNCE_MS)
})

onUnmounted(() => clearTimeout(filterTimeout))

// The catalogue's groups by category, then the library's others (PhLynx's own, imports, extra libraries) by file.
const libraryGroups = computed(() => [
  ...catalogueGroups(catalogue.modules, (moduleRef) => store.availableModules.get(moduleRef)),
  ...unclaimedGroups(store.libraryGroups, catalogue.byRef),
])

const filteredCollections = computed(() => {
  const q = appliedFilterText.value.toLowerCase().trim()
  if (!q) return libraryGroups.value

  return libraryGroups.value
    .map((group) => ({
      ...group,
      cards: group.cards.filter(
        (card) =>
          group.label.toLowerCase().includes(q) || (group.namespace ?? '').toLowerCase().includes(q) || cardMatches(card, q)
      ),
    }))
    .filter((group) => group.cards.length > 0)
})

function cardMatches(card, q) {
  if (card.label.toLowerCase().includes(q)) return true
  if (card.versions?.some(({ version, title }) => `${version} ${title}`.toLowerCase().includes(q))) return true
  return card.modules.some(
    (module) =>
      (module.moduleSubtype ?? '').toLowerCase().includes(q) || module.moduleRef.toLowerCase().includes(q)
  )
}

// ─── Namespaces ─────────────────────────────────────────────────────────────

/** Renames a namespace from its tag, leaving the group as it is; a picking library only shows the tag. */
function onNamespaceClick(event, namespace) {
  if (props.selectable) return
  event.stopPropagation()
  renameNamespace(namespace)
}

// ─── Accordion ───────────────────────────────────────────────────────────────

/** Opens or closes a group; opening a catalogue group fetches its modules not yet in the library. */
function toggleGroup({ componentFile, catalogue: modules }) {
  const idx = activeCollapseNames.value.indexOf(componentFile)
  if (idx === -1) {
    activeCollapseNames.value.push(componentFile)
    if (modules) void catalogue.loadModules(modules)
  } else activeCollapseNames.value.splice(idx, 1)
}

const isFetching = (card) => card.versions?.some(({ id }) => catalogue.loading.has(id))

// ─── Config helpers ───────────────────────────────────────────────────────────

function configLabel(config) {
  if (!config) return ''
  return [config.module_type, config.module_subtype].filter(Boolean).join(' - ')
}

// ─── Module helpers ────────────────────────────────────────────────────────────

/** The index of the config a card shows: the one chosen, else the first whose default parameter set is loaded. */
function moduleIndex(card) {
  return selectedModuleIndex[card.cardKey] ?? preferredModuleIndex(card.modules, defaultParameters.getSet)
}

function activeModule(card) {
  return card.modules[moduleIndex(card)] ?? card.modules[0]
}

/** The parameter sets imported for a module's math. */
function parameterSets(module) {
  return defaultParameters.setsFor(module.mathRef)
}

/**
 * The parameter set a module's instances are seeded with: the one chosen, else its config's default, else None (the
 * math's own values).
 */
function chosenParameterRef(module) {
  const chosen = selectedParameterRefs[module.moduleRef]
  if (chosen === NO_PARAMETER_SET) return NO_PARAMETER_SET
  return pickedRef(parameterSets(module), chosen, module.defaultParameterisation) ?? NO_PARAMETER_SET
}

function deleteModule(module) {
  const deletedModule = store.availableModules.get(module.moduleRef)
  if (!deletedModule) return

  history.executeAndAddCommand({
    type: 'remove-module',
    undo: async () => {
      store.addModule(deletedModule)
    },
    redo: async () => {
      store.removeModule(deletedModule.moduleRef)
    },
  })
}

// ─── Drag & Drop ──────────────────────────────────────────────────────────────

function handleDragStart(event, module) {
  if (props.selectable) return
  isDragging.value = true
  event.dataTransfer.effectAllowed = 'copy'
  const configIndex = selectedConfigs[module.moduleRef] ?? 0
  // "None" makes a new set of the math's values, so only when the card offers a choice; else the default applies.
  const parameterisation = parameterSets(module).length ? chosenParameterRef(module) : undefined
  onDragStart(event, { ...module, configIndex, parameterisation })
}

function handleDragEnd() {
  isDragging.value = false
}

// ─── Preview ──────────────────────────────────────────────────────────────────

function openPreview(module) {
  const parameterRef = chosenParameterRef(module)
  const set = parameterRef !== NO_PARAMETER_SET && defaultParameters.getSet(module.mathRef, parameterRef)
  previewTarget.value = {
    moduleRef: module.moduleRef,
    ports: module.ports,
    variables: module.variables,
    parameters: set ? { ref: set.ref, file: set.source.file, rows: parameterSetRows(set) } : null,
  }
  showPreview.value = true
}

// ─── Selection ────────────────────────────────────────────────────────────────

function handleSelect(module) {
  if (props.selectable) emit('select', module)
}
</script>

<style scoped>
/* ── Dynamic Theme Tokens ────────────────────────────────────────────────────── */
.mlc {
  --mlc-bg:           var(--p-surface-100);
  --mlc-surface:      var(--p-content-background);
  --mlc-border:       var(--p-content-border-color);
  --mlc-border-hover: var(--p-primary-color);
  --mlc-accent:       var(--p-primary-color);
  --mlc-accent-light: color-mix(in srgb, var(--p-primary-color) 12%, transparent);
  --mlc-text-primary: var(--p-text-color);
  --mlc-text-regular: var(--p-text-muted-color);
  --mlc-text-muted:   var(--p-text-muted-color);
  --mlc-radius:       var(--p-content-border-radius, 6px);
  --mlc-transition:   140ms ease;
}

/* ── Layout ──────────────────────────────────────────────────────────────────── */
.mlc {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--mlc-bg);
  border-radius: var(--mlc-radius);
  overflow: hidden;
}

.mlc.is-dragging .mlc__scroll {
  pointer-events: none;
}
.mlc.is-dragging .mlc__card--draggable {
  pointer-events: auto;
}

/* ── Search bar ──────────────────────────────────────────────────────────────── */
.mlc__search {
  padding: 10px 10px 8px;
  border-bottom: 1px solid var(--mlc-border);
  flex-shrink: 0;
  background: var(--mlc-surface);
}

/* ── Scroll container ────────────────────────────────────────────────────────── */
.mlc__scroll {
  flex: 1 1 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 8px 0 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--mlc-border) transparent;
}
.mlc__scroll::-webkit-scrollbar { width: 4px; }
.mlc__scroll::-webkit-scrollbar-thumb {
  background: var(--mlc-border);
  border-radius: 2px;
}

/* ── Group ───────────────────────────────────────────────────────────────────── */
.mlc__group { margin-bottom: 2px; }

.mlc__group-header {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  width: calc(100% - 12px);
  margin: 0 6px;
  padding: 5px 8px;
  background: none;
  border: none;
  border-radius: var(--mlc-radius);
  cursor: pointer;
  color: var(--mlc-text-regular);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  text-align: left;
  transition: color var(--mlc-transition), background var(--mlc-transition);
}
.mlc__group-header:hover {
  color: var(--mlc-text-primary);
  background: var(--p-surface-200);
}
.mlc__group-header.is-open {
  color: var(--mlc-accent);
  background: var(--mlc-accent-light);
}

.mlc__group-chevron {
  flex-shrink: 0;
  font-size: 12px;
  margin-top: 2px;
  transition: transform var(--mlc-transition);
}
.mlc__group-header.is-open .mlc__group-chevron {
  transform: rotate(90deg);
}

.mlc__group-name {
  flex: 1;
  min-width: 0;
}

.mlc__group-name-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  overflow-wrap: normal;
  word-break: normal;
  line-height: 1.4;
}

.mlc__group-namespace {
  display: inline-block;
  max-width: 100%;
  margin-top: 3px;
  padding: 0 0.5em;
  border-radius: 999px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: top;
  font-size: 0.7rem;
  line-height: 1.5;
  color: var(--mlc-text-muted);
  background: color-mix(in srgb, var(--mlc-text-muted) 14%, transparent);
}

.mlc__group-namespace--action {
  cursor: pointer;
}
.mlc__group-namespace--action:hover,
.mlc__group-namespace--action:focus-visible {
  color: var(--mlc-accent);
  background: var(--mlc-accent-light);
}

.mlc__group-count {
  flex-shrink: 0;
  margin-top: 2px;
  align-self: flex-start;
  font-size: 0.7rem;
}

/* ── Slide transition ────────────────────────────────────────────────────────── */
.mlc__group-body {
  padding: 4px 8px 6px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.slide-enter-active,
.slide-leave-active { transition: opacity 130ms ease, transform 130ms ease; }
.slide-enter-from,
.slide-leave-to     { opacity: 0; transform: translateY(-4px); }

/* ── Module card ─────────────────────────────────────────────────────────────── */
.mlc__card {
  border: 1px solid var(--mlc-border);
  border-radius: var(--mlc-radius);
  background: var(--mlc-surface);
  transition: border-color var(--mlc-transition), box-shadow var(--mlc-transition);
  user-select: none;
}

.mlc__card--draggable { cursor: grab; }
.mlc__card--draggable:active { cursor: grabbing; }
.mlc__card--selectable { cursor: pointer; }
/* A stub has no math, so it can't be dragged or selected, but it must still be removable. */
.mlc__card--stub { cursor: not-allowed; }
.mlc__card--stub .mlc__card-header > :not(.mlc__remove-btn),
.mlc__card--stub .mlc__config-row { opacity: 0.45; }

.mlc__card--draggable:hover,
.mlc__card--selectable:not(.mlc__card--stub):hover {
  border-color: var(--mlc-accent);
  box-shadow: 0 0 0 2px var(--mlc-accent-light), 0 2px 6px color-mix(in srgb, var(--p-text-color) 18%, transparent);
}

/* ── Card inner layout ───────────────────────────────────────────────────────── */
.mlc__card-inner {
  display: flex;
  align-items: flex-start;
  gap: 4px;
}

.mlc__card-body {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
}

.mlc__card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mlc__card-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
  color: var(--mlc-text-primary);
}

.mlc__card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.mlc__badge {
  font-size: 0.7rem;
}

.mlc__preview-btn {
  width: 24px !important;
  height: 24px !important;
}

/* ── Config row ──────────────────────────────────────────────────────────────── */
.mlc__config-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.mlc__row-label {
  flex: 0 0 4.5rem;
  font-size: 0.75rem;
  color: var(--mlc-text-muted);
}

.mlc__config-select { flex: 1; min-width: 0; }

/* ── Empty State ─────────────────────────────────────────────────────────────── */
.mlc__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  color: var(--mlc-text-regular);
  text-align: center;
}

.mlc__empty-icon {
  font-size: 2.5rem;
  margin-bottom: 8px;
  color: var(--mlc-text-muted);
}

.mlc__empty-text {
  font-size: 0.875rem;
  margin: 0;
}
</style>
<style>
/* Unscoped on purpose: these need to react to the .p-dark class that lives
   on <html>, and Vue's scoped-style compiler can't reliably combine an
   ancestor selector living outside the component with a scoped descendant
   (:global(.p-dark) .mlc silently drops the .mlc part). .mlc / .mlc__group-header
   are specific enough to this component that going unscoped here is safe.

   --p-surface-* are raw palette values that don't swap with light/dark mode
   on their own (only semantic tokens like --p-content-background do), so
   these need an explicit override. */
.p-dark .mlc {
  --mlc-bg: var(--p-surface-950);
}

.p-dark .mlc__group-header:hover {
  background: var(--p-surface-800);
}
</style>