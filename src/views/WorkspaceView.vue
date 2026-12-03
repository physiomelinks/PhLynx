<template>
  <div class="app-layout-container">
    <header class="app-header">
      <div class="file-uploads">
        <div class="file-io-buttons">
          <!-- Hidden File Input for Workspace Load -->
          <input
            ref="workspaceFileInput"
            type="file"
            accept=".json"
            style="display: none"
            @change="handleLoadWorkspace"
          />
          <Button
            v-if="appSettings.toolbarLoad"
            icon="pi pi-folder-open"
            size="small"
            variant="text"
            aria-label="Load workspace"
            v-hint.bottom="'Load workspace'"
            @click="$refs.workspaceFileInput.click()"
          />

          <Button
            v-if="appSettings.toolbarSave"
            icon="pi pi-save"
            size="small"
            variant="text"
            aria-label="Save workspace"
            v-hint.bottom="'Save workspace'"
            @click="handleSaveWorkspace"
            :style="{ marginLeft: appSettings.toolbarLoad ? '10px' : 0 }"
            :disabled="!hasWorkspaceContent"
          />

          <Divider v-if="toolbarDividers.cleanUp" layout="vertical" style="margin: 0 15px" />

          <Button
            v-if="appSettings.toolbarCleanUp"
            iconOnly
            size="small"
            variant="text"
            severity="warn"
            aria-label="Clean up workspace"
            v-hint.bottom="'Clean up workspace'"
            @click="handleAutoLayout"
            :disabled="!somethingAvailable || viewMode.isBio"
          >
            <DustpanBrush />
          </Button>

          <Button
            v-if="appSettings.toolbarClear"
            icon="pi pi-eraser"
            size="small"
            variant="text"
            severity="danger"
            aria-label="Clear workspace"
            v-hint.bottom="'Clear workspace'"
            @click="handleClearWorkspace"
            :style="{ marginLeft: appSettings.toolbarCleanUp ? '10px' : 0 }"
            :disabled="!hasWorkspaceContent"
          />

          <template v-if="appSettings.toolbarUndoRedo">
            <Divider v-if="toolbarDividers.undoRedo" layout="vertical" style="margin: 0 15px" />

            <Button
              iconOnly
              icon="pi pi-undo"
              size="small"
              variant="text"
              severity="secondary"
              aria-label="Undo"
              v-hint.bottom="'Undo'"
              @click="handleUndo"
              :disabled="!historyStore.canUndo"
            />

            <Button
              iconOnly
              icon="pi pi-refresh"
              size="small"
              variant="text"
              severity="secondary"
              aria-label="Redo"
              v-hint.bottom="'Redo'"
              @click="handleRedo"
              style="margin-left: 10px"
              :disabled="!historyStore.canRedo"
            />
          </template>

          <template v-if="appSettings.toolbarAddHandles">
            <Divider v-if="toolbarDividers.addHandles" layout="vertical" style="margin: 0 15px" />

            <Button
              iconOnly
              variant="text"
              severity="secondary"
              aria-label="Add left handle"
              v-hint.bottom="'Add left handle'"
              :disabled="!somethingSelected"
              @click="addHandle('left')"
            >
              <AddHandleLeft />
            </Button>

            <Button
              iconOnly
              style="margin-left: 5px"
              variant="text"
              severity="secondary"
              aria-label="Add top handle"
              v-hint.bottom="'Add top handle'"
              :disabled="!somethingSelected"
              @click="addHandle('top')"
            >
              <AddHandleTop />
            </Button>

            <Button
              iconOnly
              style="margin-left: 5px"
              variant="text"
              severity="secondary"
              aria-label="Add right handle"
              v-hint.bottom="'Add right handle'"
              :disabled="!somethingSelected"
              @click="addHandle('right')"
            >
              <AddHandleRight />
            </Button>

            <Button
              iconOnly
              style="margin-left: 5px"
              variant="text"
              severity="secondary"
              aria-label="Add bottom handle"
              v-hint.bottom="'Add bottom handle'"
              :disabled="!somethingSelected"
              @click="addHandle('bottom')"
            >
              <AddHandleBottom />
            </Button>
          </template>

          <Divider v-if="toolbarDividers.tools" layout="vertical" style="margin: 0 15px" />

          <Button
            v-if="appSettings.toolbarMacroBuilder"
            iconOnly
            icon="pi pi-hammer"
            size="small"
            variant="text"
            severity="info"
            aria-label="Open macro builder"
            v-hint.bottom="'Open macro builder'"
            @click="onOpenMacroBuilderDialog"
          />

          <Button
            v-if="appSettings.toolbarSimulationSettings"
            iconOnly
            :style="{ marginLeft: appSettings.toolbarMacroBuilder ? '10px' : 0 }"
            size="small"
            variant="text"
            severity="info"
            :disabled="!somethingAvailable"
            aria-label="Configure simulation settings"
            v-hint.bottom="'Configure simulation settings'"
            @click="onOpenSimSettingsDialog"
          >
            <SimulationSettingsIcon />
          </Button>

          <!-- Always shown: it is where hidden toolbar buttons are brought back. -->
          <Button
            iconOnly
            :style="{ marginLeft: toolbarDividers.toolsLead ? '10px' : 0 }"
            icon="pi pi-cog"
            size="small"
            variant="text"
            severity="info"
            aria-label="Settings"
            v-hint.bottom="'Settings'"
            @click="onOpenSettingsDialog"
          />

          <Divider v-if="toolbarDividers.transfer" layout="vertical" style="margin: 0 15px" />

          <!-- Import Dropdown / SplitButton -->
          <SplitButton
            v-if="appSettings.toolbarImport"
            text
            size="small"
            :model="importMenuItems"
            severity="primary"
            @click="triggerCurrentImport"
            :disabled="currentImportDisabled"
            v-tooltip.bottom="{
              value: currentImportDisabled
                ? 'The Import option is disabled because CellML library is not ready yet.'
                : `Import ${currentImportMode.label}`,
            }"
          >
            <template #icon>
              <ImportIcon />
            </template>
            <!-- Dropdown Menu Item Icons -->
            <template #item="{ item, props }">
              <a class="p-menuitem-link" v-ripple v-bind="props.action">
                <!-- If icon is a Vue component -->
                <component :is="item.icon" v-if="typeof item.icon !== 'string'" class="p-menuitem-icon" />
                <!-- If icon is a PrimeIcon class string -->
                <span v-else :class="[item.icon, 'p-menuitem-icon']"></span>

                <span class="p-menuitem-text">{{ item.label }}</span>
              </a>
            </template>
          </SplitButton>

          <!-- Export Dropdown / SplitButton -->
          <SplitButton
            v-if="appSettings.toolbarExport"
            text
            size="small"
            :model="exportMenuItems"
            severity="primary"
            :style="{ marginLeft: appSettings.toolbarImport ? '10px' : 0 }"
            @click="triggerCurrentExport"
            :disabled="!somethingAvailable || currentExportDisabled"
            v-tooltip.bottom="{
              value:
                !somethingAvailable || currentExportDisabled
                  ? cellMlExportTooltip
                  : `Export ${currentExportMode.label}`,
            }"
          >
            <template #icon>
              <ExportIcon />
            </template>
            <!-- Dropdown Menu Item Icons -->
            <template #item="{ item, props }">
              <a class="p-menuitem-link" v-ripple v-bind="props.action">
                <!-- If icon is a Vue component -->
                <component :is="item.icon" v-if="typeof item.icon !== 'string'" class="p-menuitem-icon" />
                <!-- If icon is a PrimeIcon class string -->
                <span v-else :class="[item.icon, 'p-menuitem-icon']"></span>

                <span class="p-menuitem-text">{{ item.label }}</span>
              </a>
            </template>
          </SplitButton>

          <!-- Send Dropdown / SplitButton -->
          <SplitButton
            v-if="appSettings.toolbarSendTo"
            text
            size="small"
            icon="pi pi-send"
            :model="sendMenuItems"
            severity="primary"
            @click="triggerCurrentSend"
            :disabled="!somethingAvailable || currentSendDisabled"
            v-tooltip.bottom="{
              value:
                !somethingAvailable || currentSendDisabled
                  ? currentSendMode.isSelection && somethingAvailable
                    ? 'Select instances to send them on their own.'
                    : 'The Send option is disabled because there is nothing to send. Please add some modules to the workspace first.'
                  : `Send to ${currentSendMode.label}`,
            }"
          >
            <!-- Dropdown Menu Item Icons -->
            <template #item="{ item, props }">
              <a class="p-menuitem-link" v-ripple v-bind="props.action">
                <!-- If icon is a Vue component -->
                <component :is="item.icon" v-if="typeof item.icon !== 'string'" class="p-menuitem-icon" />
                <!-- If icon is a PrimeIcon class string -->
                <span v-else :class="[item.icon, 'p-menuitem-icon']"></span>

                <span class="p-menuitem-text">{{ item.label }}</span>
              </a>
            </template>
          </SplitButton>
        </div>
      </div>

      <div class="header-right-actions">
        <ViewModeToggle style="margin-left: 20px" />
      </div>
    </header>

    <div class="app-body-container">
      <ResizableLibraryPanel
        :initial-width="300"
        :min-width="150"
        :max-width="400"
        @resize="onLibraryPanelResize"
      >
        <!-- The library's two tabs name the panel: the modules to place, and the pieces the physiology view is
             built from. A narrow panel shows only their icons; each keeps its name as its aria-label and hint. -->
        <template #title>
          <div class="library-tabs" role="tablist" aria-label="Library">
            <button
              type="button"
              role="tab"
              :class="['library-tab', { 'library-tab--active': libraryTab === 'modules' }]"
              :aria-selected="libraryTab === 'modules'"
              aria-label="Modules"
              v-hint.bottom="'Modules'"
              data-testid="library-tab-modules"
              @click="libraryTab = 'modules'"
            >
              <i class="pi pi-box" aria-hidden="true"></i>
              <span class="library-tab-label">Modules</span>
            </button>
            <button
              type="button"
              role="tab"
              :class="['library-tab', { 'library-tab--active': libraryTab === 'build' }]"
              :aria-selected="libraryTab === 'build'"
              aria-label="Build"
              v-hint.bottom="'Build'"
              data-testid="library-tab-build"
              @click="libraryTab = 'build'"
            >
              <i class="pi pi-hammer" aria-hidden="true"></i>
              <span class="library-tab-label">Build</span>
            </button>
          </div>
        </template>
        <div class="library-tabbed">
          <div v-show="libraryTab === 'modules'" class="library-tab-panel" role="tabpanel">
            <LibraryArea />
          </div>
          <div v-if="libraryTab === 'build'" class="library-tab-panel library-tab-panel--scroll" role="tabpanel">
            <BioBuildPalette v-if="viewMode.isBio" />
            <!-- The pieces are placed on the physiology view, so elsewhere the tab offers to open it. -->
            <div v-else class="library-build-elsewhere" data-testid="library-build-elsewhere">
              <p>Cells, compartments and templates are built on the Physiology view.</p>
              <Button
                label="Switch to Physiology view"
                icon="pi pi-arrow-right"
                icon-pos="right"
                size="small"
                outlined
                data-testid="library-build-switch-view"
                @click="viewMode.mode = 'bio'"
              />
            </div>
          </div>
        </div>
      </ResizableLibraryPanel>
      <main
        class="workbench-main"
        :style="{
          '--library-panel-width': libraryPanelWidth + 'px',
          '--context-sidebar-width': contextSidebarWidth + 'px',
          '--context-panel-cover': contextPanelCover + 'px',
        }"
      >
        <div
          v-show="!viewMode.isBio"
          class="workspace-search-container"
          :class="{ 'search-inactive': !isSearchFocused && !searchQuery, 'search-mode-var': parsedQuery.mode === 'var' }"
        >
          <SearchField
            ref="searchInputRef"
            v-model="searchQuery"
            label="Search instances"
            @input="runSearch()"
            @keydown="onSearchKeydown"
            @focus="onSearchFocus"
            @blur="onSearchBlur"
            @clear="clearSearch"
          />
          <div v-if="showModePicker" class="search-suffix-content">
            <ul class="search-match-list search-mode-picker">
              <li
                v-for="(mode, index) in SEARCH_MODES"
                :key="mode.label"
                class="search-match-item"
                :class="{ active: index === pickerIndex }"
                @mousedown.prevent="pickMode(index)"
              >
                {{ mode.label }}
                <span class="search-match-vars">{{ mode.hint }}</span>
              </li>
            </ul>
          </div>
          <div v-else-if="searchQuery" class="search-suffix-content">
            <div class="search-suffix-header">
              <Tag v-if="parsedQuery.mode === 'var'" value="var" severity="secondary" rounded />
              <span v-if="matchCount !== null" class="search-match-count">
                <template v-if="parsedQuery.mode === 'var'">
                  {{ matchCount }} instance{{ matchCount !== 1 ? 's' : '' }}
                </template>
                <template v-else>{{ matchCount }} match{{ matchCount !== 1 ? 'es' : '' }}</template>
              </span>
              <div v-if="matchCount >= 1" class="search-nav-buttons">
                <Button
                  v-if="matchCount > 1"
                  icon="pi pi-chevron-up"
                  size="small"
                  text
                  @click="cycleToPreviousMatch"
                  title="Previous match (Shift+Enter)"
                />
                <Button
                  icon="pi pi-chevron-down"
                  size="small"
                  text
                  @click="cycleToNextMatch"
                  :title="matchCount === 1 ? 'Zoom to match (Enter)' : 'Next match (Enter)'"
                />
              </div>
            </div>
            <ul v-if="matchCount >= 1" ref="matchListRef" class="search-match-list">
              <li
                v-for="(match, index) in matchingNodesList"
                :key="match.node.id"
                class="search-match-item"
                :class="{ active: index === currentMatchIndex }"
                @click="selectMatch(index)"
              >
                {{ match.node.data?.name || match.node.data?.moduleRef || match.node.id }}
                <span
                  v-if="match.variables.length"
                  class="search-match-vars"
                  :title="match.variables.map(describeMatchedVariable).join(', ')"
                >
                  {{ match.variables.slice(0, 3).map(describeMatchedVariable).join(', ')
                  }}{{ match.variables.length > 3 ? ` +${match.variables.length - 3} more` : '' }}
                </span>
              </li>
            </ul>
            <p v-else-if="matchCount === 0" class="search-empty">
              <template v-if="parsedQuery.mode === 'var'">No instance has a variable matching '{{ parsedQuery.term }}'</template>
              <template v-else>No instances match '{{ parsedQuery.term }}'</template>
            </p>
          </div>
        </div>

        <div
          class="dnd-flow"
          @drop="onDrop"
          @dragover.prevent
          @dragenter.prevent
          @dragleave="onFileDragLeave"
        >
          <Transition name="fade">
            <div v-if="isUrlLoading || dropLoadingMessage" class="flow-loading-overlay">
              <i class="pi pi-spin pi-spinner loading-icon" />
              <span>{{ isUrlLoading ? 'Populating Workspace...' : dropLoadingMessage }}</span>
            </div>
          </Transition>
          <div v-if="isFileDragOver && !dropLoadingMessage" class="file-drop-overlay">
            <i class="pi pi-file-import file-drop-icon" />
            <span>Drop .cellml or .omex files to load</span>
          </div>
          <Toast
            v-if="!isUrlLoading"
            position="top-right"
            :style="{ top: `${toastTop}px`, right: `${contextPanelCover + 25}px` }"
          >
            <template #message="slotProps">
              <div class="p-toast-message-text" style="flex: 1">
                <!-- Summary / Title -->
                <div
                  v-if="slotProps.message.summary"
                  class="p-toast-summary font-bold"
                  style="line-height: 1.2; margin-bottom: 4px"
                >
                  {{ slotProps.message.summary }}
                </div>

                <!-- Detail / Message Content -->
                <div class="p-toast-detail" style="line-height: 1.5">
                  <component v-if="typeof slotProps.message.detail === 'object'" :is="slotProps.message.detail" />
                  <div v-else v-html="slotProps.message.detail" />
                </div>
              </div>
            </template>
          </Toast>
          <VueFlow
            :id="FLOW_IDS.MAIN"
            @dragover="onDragOver"
            @dragleave="onDragLeave"
            @nodes-change="onNodeChange"
            @edges-change="onEdgeChange"
            @edge-double-click="onEdgeDoubleClick"
            @edge-context-menu="onEdgeContextMenu"
            @pane-context-menu="onPaneContextMenu"
            @pane-click="onPaneClick"
            class="main-flow"
            :max-zoom="1.5"
            :min-zoom="0.1"
            :default-edge-options="edgeLineOptions"
            :connection-line-options="edgeLineOptions"
            :nodes="nodes"
            :delete-key-code="dialogVisible || viewMode.isBio || deletesPieces ? [] : ['Backspace', 'Delete']"
            :class="{ 'main-flow--hidden': viewMode.isBio }"
            :inert="viewMode.isBio || null"
          >
            <component :is="'style'" v-if="highlightCss">{{ highlightCss }}</component>
            <HelperLines :horizontal="helperLineHorizontal" :vertical="helperLineVertical" :alignment="alignment" />
            <!-- Not kept while the diagram is hidden: it would redraw every node for each edit in the physiology view -->
            <FlowMiniMap
              v-if="!viewMode.isBio"
              :pannable="true"
              :zoomable="true"
              :node-color="miniMapNodeColour"
              class="mini-map"
            />
            <Controls :fit-view-params="fitViewParams">
              <ControlButton :disabled="screenshotDisabled" :title="imageExportTitle" @click="doImageExport">
                <i class="pi pi-image"></i>
              </ControlButton>
            </Controls>
            <template #edge-smoothstep="edgeProps">
              <CouplingEdge v-bind="edgeProps" />
            </template>
            <template #node-instanceNode="props">
              <InstanceNode
                :id="props.id"
                :data="props.data"
                :selected="props.selected"
                @open-instance-editor="onOpenInstanceEditorDialog"
                @open-context-menu="onNodeContextMenu"
                :ref="(el) => (nodeRefs[props.id] = el)"
              />
            </template>
            <Workbench>
              <p v-if="isDragOver">Drop here</p>
            </Workbench>
          </VueFlow>
          <BioFlow
            v-if="viewMode.isBio"
            ref="bioFlowRef"
            class="bio-flow-layer"
            :create-instance="createBioInstance"
            :connect-instances="connectBioInstances"
            :disconnect-instances="disconnectBioInstances"
            :fit-view-params="fitViewParams"
            :parameter-set-menu="parameterSetMenuFor"
            @open-instance-editor="onOpenInstanceEditorDialog"
            @open-edge-dialog="(edgeId) => onEdgeDoubleClick({ edge: findEdge(edgeId) })"
            @export-image="exportImageOf"
          />
          <div v-if="showRecovery" class="recovery-layer">
            <RecoveryPanel
              :drafts="recovery.drafts.value"
              :restoring="recovery.restoring.value"
              @restore="onRestoreDraft"
              @discard="onDiscardDraft"
              @dismiss="recoveryDismissed = true"
            />
          </div>
        </div>
      </main>
      <ContextSidebar
        ref="contextSidebarRef"
        :initial-width="480"
        :min-width="260"
        :max-width="1200"
        :bio-properties="viewMode.isBio ? (bioFlowRef?.properties ?? null) : null"
        @resize="onContextSidebarResize"
        @open-inspection-module-dialog="onOpenInspectionModuleDialog"
      />
    </div>
  </div>

  <!-- PrimeVue Confirmation Dialog Service component -->
  <ConfirmDialog />

  <InstanceEditorDialog
    v-model="instanceEditorDialogVisible"
    :id="currentEditingNode?.id"
    :initial-name="currentEditingNode?.name"
    :math-ref="currentEditingNode?.mathRef"
    :variables="currentEditingNode?.variables"
    :initial-ports="currentEditingNode?.ports"
    :existing-names="allNodeNames"
    :default-tab="instanceEditorDefaultTab"
    @confirm="onInstanceEditConfirm"
  />
  <CelldlEditorHost v-if="isCelldlEditorRequested" />

  <SaveDialog v-model="saveDialogVisible" :default-name="sessionMetadataStore.lastSaveName" @confirm="onSaveConfirm" />

  <SaveDialog
    v-model="exportDialogVisible"
    :title="`Export for ${currentExportMode.label}`"
    :default-name="sessionMetadataStore.lastSaveName"
    :suffix="currentExportMode.suffix"
    @confirm="onExportConfirm"
  />

  <ModuleReplacementDialog
    v-model="replacementDialogVisible"
    :current-instance="currentEditingNode"
    @confirm="onReplaceConfirm"
  />

  <CreateInspectionModuleDialog
    v-model="inspectionModuleDialogVisible"
    :nodes="nodes"
    :editing-module="editingInspectionModule"
    :existing-modules="inspectionModuleStore.modules"
    @confirm="handleCreateInspectionModule"
  />

  <MacroBuilderDialog v-model="macroBuilderDialogVisible" @generate="onMacroBuilderGenerate" />

  <SimulationFloatingViewer :nodes="nodes" :is-canvas-shown="route.name === 'workspace'" />
  <SimSettingsDialog v-model="simSettingsDialog.visible" :section="simSettingsDialog.section" :nodes="nodes" />

  <ProtocolDialog v-model="protocolDialog.visible" :nodes="nodes" />

  <SettingsDialog v-model="settingsDialogVisible" />

  <ImportDialog
    ref="importDialogRef"
    v-model="importDialogVisible"
    :config="currentImportConfig"
    @confirm="onImportConfirm"
  />

  <PaneContextMenu ref="contextMenuRef" :items="contextMenuItems" />

  <EdgeConnectionDialog
    v-model="edgeConnectionDialogVisible"
    :source-node="edgeDialogSourceNode"
    :target-node="edgeDialogTargetNode"
    :active-edge="edgeDialogActiveEdge"
    :subgraph="edgeDialogSubgraph"
    :ordinals="edgeDialogOrdinals"
    @confirm="onEdgeConnectionConfirm"
  />
</template>

<script>
export default {
  name: 'WorkspaceView',
}
</script>

<script setup>
import { computed, h, markRaw, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useVueFlow, VueFlow } from '@vue-flow/core'
import { useRoute } from 'vue-router'

import Button from 'primevue/button'
import SplitButton from 'primevue/splitbutton'
import JSZip from 'jszip'
import Divider from 'primevue/divider'
import SearchField from '../components/SearchField.vue'
import Tag from 'primevue/tag'
import ConfirmDialog from 'primevue/confirmdialog'
import BioFlow from '../components/bio/BioFlow.vue'
import ViewModeToggle from '../components/bio/ViewModeToggle.vue'
import { useViewModeStore } from '../stores/viewModeStore'
import { Toast } from 'primevue'
import { useToast } from 'primevue/usetoast'

import { Controls, ControlButton } from '@vue-flow/controls'

import { useLibraryStore } from '../stores/libraryStore'
import { useSessionMetadataStore } from '../stores/sessionMetadataStore'
import { useFlowHistoryStore } from '../stores/historyStore'
import { getUndoRedoAction, useFlowHistory } from '../composables/useFlowHistory'
import { useConnect } from '../composables/useConnect'
import { useCellmlDrop } from '../composables/useCellmlDrop'
import { useCelldlImport } from '../composables/useCelldlImport'
import { useAnnotationDrivenEdges } from '../composables/useAnnotationDrivenEdges'
import { useSimulationResultsStore } from '../stores/simulationResultsStore'
import { useSimulationSettingsStore } from '../stores/simulationSettingsStore'
import { useInspectionModuleStore } from '../stores/inspectionModuleStore'
import { useOmexStore } from '../stores/omexStore'
import { useBioPiecesStore } from '../stores/bioPiecesStore'

import { importOmexFile, extractOmexArchive, readArchiveEntries, registerArchiveUnits } from '../services/import/omex'
import { readArchiveStudy, registerStudyLibrary } from '../services/import/omexStudy'
import { buildRestoredPorts, restoreOmexAnnotations } from '../services/import/omexAnnotations'
import { withAnnotationData } from '../services/annotations/nodeData'
import { drivenSummary } from '../services/annotations/edgeCouplings'
import { findParamsForIdExtra, parseParamsForId, resolveParamsForIdRows } from '../services/simulation/paramsForId'
import { putSlider } from '../services/simulation/parameterSliders'

import useDragAndDrop from '../composables/useDnD'
import { useHandleManagement } from '../composables/useHandleManagement'
import { useInstanceSave } from '../composables/useInstanceSave'
import { useSidecarImport } from '../composables/useSidecarImport'
import { useNodeDataHistory } from '../composables/useNodeDataHistory'
import { useParametersImport } from '../composables/useParametersImport'
import { useLinkedSetsReport } from '../composables/useLinkedSetsReport'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { useLoadFromInstanceArray } from '../composables/useLoadFromInstanceArray'
import { useLoadFromCellML } from '../composables/useLoadFromCellml'
import { useLoadFromUrl } from '../composables/useLoadFromUrl'
import { createUrlLoaders } from '../services/urlLoaders'
import { parseCellMLConnections } from '../services/import/parseCellmlConnections'
import { prepareCellmlImport } from '../services/import/prepareCellml'
import { configNamespace, incomingFromCellml, planNamespaceImport } from '../services/import/namespaceImport'
import { namespaceOfFileKey } from '../utils/namespaces'
import { useGtm } from '../composables/useGtm'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { installUnloadGuard, registerWorkspaceSaver, useUnsavedChanges } from '../composables/useUnsavedChanges'
import { useImportExportSend } from '../composables/useImportExportSend'

import LibraryArea from '../components/LibraryArea.vue'
import BioBuildPalette from '../components/bio/BioBuildPalette.vue'
import ResizableLibraryPanel from '../components/ResizableLibraryPanel.vue'
import RecoveryPanel from '../components/RecoveryPanel.vue'
import { useWorkspaceRecovery } from '../composables/useWorkspaceRecovery'
import { useWhatsNew } from '../composables/useWhatsNew'
import Workbench from '../components/WorkbenchArea.vue'
import CouplingEdge from '../components/CouplingEdge.vue'
import InstanceNode from '../components/InstanceNode.vue'
import ImportDialog from '../components/ImportDialog.vue'
import ModuleReplacementDialog from '../components/ModuleReplacementDialog.vue'
import SaveDialog from '../components/SaveDialog.vue'
import MacroBuilderDialog from '../components/MacroBuilderDialog.vue'
import SimSettingsDialog from '../components/SimSettingsDialog.vue'
import ProtocolDialog from '../components/ProtocolDialog.vue'
import SimulationFloatingViewer from '../components/simulation/SimulationFloatingViewer.vue'
import { setWorkspaceMounted } from '../router/workspaceMount'
import EdgeConnectionDialog from '../components/EdgeConnectionDialog.vue'
import FlowMiniMap from '../components/FlowMiniMap.vue'
import SettingsDialog from '../components/SettingsDialog.vue'
import HelperLines from '../components/HelperLines.vue'
import PaneContextMenu from '../components/PaneContextMenu.vue'
import { routeEdgesAroundModules, setEdgeRoute } from '../composables/useEdgeRouteEditing'
import InstanceEditorDialog from '../components/InstanceEditorDialog.vue'
import CelldlEditorHost from '../components/celldl/CelldlEditorHost.vue'
import CreateInspectionModuleDialog from '../components/dialogs/CreateInspectionModule.vue'
import ContextSidebar from '../components/ContextSidebar.vue'

import AddHandleBottom from '../components/icons/AddHandles/AddHandleBottom.vue'
import AddHandleLeft from '../components/icons/AddHandles/AddHandleLeft.vue'
import AddHandleTop from '../components/icons/AddHandles/AddHandleTop.vue'
import AddHandleRight from '../components/icons/AddHandles/AddHandleRight.vue'
import DustpanBrush from '../components/icons/DustpanBrush.vue'
import SimulationSettingsIcon from '../components/icons/SimulationSettingsIcon.vue'
import ImportIcon from '../components/icons/ImportIcon.vue'
import ExportIcon from '../components/icons/ExportIcon.vue'

import { useScreenshot } from '../services/useScreenshot'
import { useMacroGenerator } from '../services/generate/generateWorkflow'
import { separateNodeParameters } from '../services/workspaceMigrator'
import { loadWorkspaceFile } from '../services/workspaceFile'
import { useWorkspaceSaveLoad } from '../composables/useWorkspaceSaveLoad'
import { useSimulation } from '../composables/useSimulation'
import { useSimSettingsDialog } from '../composables/useSimSettingsDialog'
import { useProtocolDialog } from '../composables/useProtocolDialog'
import { useFloatingViewer } from '../composables/useFloatingViewer'
import { useActiveDocumentListeners } from '../composables/useActiveDocumentListeners'
import { useCelldlEditorHost } from '../composables/useCelldlEditorHost'
import { useWorkspaceSearch } from '../composables/useWorkspaceSearch'
import { SEARCH_MODES, variableKindLabel } from '../utils/workspaceSearch'
import { scopeFlowObject } from '../services/simulation/scopedModel'
import { collectSnapshotMath, getSnapshotMathSource } from '../services/flowSnapshotMath'
import { relayoutNodes } from '../services/layouts/physics'
import { extractSimData as extractSimDataFromSedml } from '../services/import/sedml'
import { extractSimData as extractSimDataFromSimulationJson } from '../services/import/simulation'
import { buildInstance } from '../services/import/buildWorkflow'

import { notify } from '../utils/notify'
import { getHelperLines } from '../utils/helperLines'
import { getPurgedUrlForResource, getUrlForResource, loadManifest } from '../utils/resources'
import { useClearWorkspace } from '../composables/useClearWorkspace'
import { shouldIgnoreShortcut, useWorkspaceClipboard } from '../composables/useWorkspaceClipboard'
import { deleteInstances, deletionMessage, isDeleteKey, planDeletion } from '../services/bioView/deletion'
import { owedSites, pieceNameOf, piecesOrphanedBy, piecesOwed } from '../services/bioView/pieces/pairing'
import { topologyOf } from '../services/bioView/pieces/topology'
import { usePlacementLinks } from '../composables/usePlacementLinks'
import { usePiecePairing } from '../composables/usePiecePairing'
import { pieceSiteRef } from '../services/bioView/pieces/layout'
import { placeholderName } from '../services/bioView/placeholders'
import { getId as getNextNodeId } from '../utils/nodes'
import { useColorScheme } from '../composables/useColorScheme'
import { useAppSettings } from '../composables/useAppSettings'
import { shownToolbarDividers } from '../utils/appSettings'
import { useNodeThemeStore } from '../stores/nodeThemeStore'
import { categoryColour } from '../utils/nodeThemes'
import { cyrb53, takeInputFile } from '../utils/misc'
import { buildGhostHandles, normaliseHandleSlots } from '../utils/handles'
import { processCellMLDataInBackground } from '../services/libcellml/cellmlImport'
import { loadParametersFromCellMLInBackground } from '../services/libcellml/modelQueries'
import {
  DEFAULT_PROJECT_NAME,
  edgeLineOptions,
  FLOW_IDS,
  IMPORT_KEYS,
  NEW_INSTANCE_MODULE_REF,
  NUM_GHOST_HANDLES_TOP_BOT,
  NUM_GHOST_HANDLES_LEFT_RIGHT,
  PANEL_RESIZE_HANDLE_WIDTH,
  PHLYNX_PROJECT_VERSION,
} from '../utils/constants'
import { edgeOrdinals, resolvePortCouplings } from '../utils/edges'
import { clearWaypoints, getEdgeWaypoints } from '../utils/edgeRoute'
import { parseParameters } from '../utils/import'
import { applyParameterValues, applyParametersToNodes, skippedParametersMessage } from '../utils/parameters'
import { buildParametersReport } from '../utils/parameters/apply'
import { parameterSetMenu } from '../utils/parameters/sets'
import { detachReactivity } from '../utils/reactivity'
import { saveWithDialog, stripExtension } from '../utils/save'

const workspaceFileInput = ref(null)

const libraryPanelWidth = ref(0)
function onLibraryPanelResize(width) {
  libraryPanelWidth.value = width
}
const contextSidebarWidth = ref(0)
function onContextSidebarResize(width) {
  contextSidebarWidth.value = width
}

/** How much of the canvas's right edge the floating context panel covers: none while it is closed. */
const contextPanelCover = computed(() =>
  contextSidebarWidth.value ? contextSidebarWidth.value + PANEL_RESIZE_HANDLE_WIDTH : 0
)

const fitViewParams = computed(() => ({
  padding: {
    left: `${libraryPanelWidth.value + 40}px`,
    right: contextPanelCover.value ? `${contextPanelCover.value + 40}px` : 0.1,
    top: 0.1,
    bottom: 0.1,
  },
  duration: 200,
}))

const SEARCH_BAR_TOP = 150
const TOAST_GAP_BELOW_SEARCH_BAR = 16
const toastTop = computed(() => SEARCH_BAR_TOP + TOAST_GAP_BELOW_SEARCH_BAR)

const {
  addEdges,
  addNodes,
  addSelectedNodes,
  dimensions,
  edges,
  findEdge,
  findNode,
  fitView,
  fromObject,
  getSelectedNodes,
  getSelectedEdges,
  nodes,
  onConnectEnd,
  removeEdges,
  removeNodes,
  removeSelectedNodes,
  screenToFlowCoordinate,
  setViewport,
  toObject,
  updateNodeData,
  viewport,
  vueFlowRef,
} = useVueFlow(FLOW_IDS.MAIN)
const { processMacroGeneration } = useMacroGenerator()
const { confirm, choose, prompt } = useConfirmDialog()
const toast = useToast()
const route = useRoute()

const pendingHistoryNodes = new Set()

const {
  onDragOver: onDragOverModule,
  onDrop: onDropModule,
  onDragLeave,
  isDragOver,
  buildInstanceNode,
  createInstanceNode,
} = useDragAndDrop(pendingHistoryNodes)

const {
  activateHandle,
  addHandle: addHandleToNode,
  confirmActivation,
  revertPendingGhostIfUnused,
  revertHandlesForEdge,
  reactivateEdgeHandles,
  revertHandleIfUnused,
} = useHandleManagement()
const { recordEdit, findIncidentEdgeIds } = useNodeDataHistory(FLOW_IDS.MAIN)
const { driveEdgesNow, prepareDriving, findNodesToDrive } = useAnnotationDrivenEdges()
const { saveInstanceEdit, savePortEdit } = useInstanceSave(FLOW_IDS.MAIN)
const defaultParametersStore = useDefaultParametersStore()
const { importParameterFile, importParameterFiles, applyLinkedSets, applySetToNode, retryCsvAsModule } = useParametersImport({
  nodes,
  recordEdit,
  confirm,
  choose,
  prompt,
})
// Sets a config links as it arrives are offered to the instances named after them and reported then, or at the end
// of the import that brought it.
const { holdLinkReports } = useLinkedSetsReport((report) => notify(report), applyLinkedSets)
const { importSidecars } = useSidecarImport(FLOW_IDS.MAIN)

/** The physiological view, while shown: its own dialogs hold the workspace's shortcuts too. */
const bioFlowRef = ref(null)

const dialogVisible = computed(() => {
  return (
    !!bioFlowRef.value?.isDialogOpen ||
    saveDialogVisible.value ||
    importDialogVisible.value ||
    exportDialogVisible.value ||
    replacementDialogVisible.value ||
    macroBuilderDialogVisible.value ||
    simSettingsDialog.visible ||
    protocolDialog.visible ||
    settingsDialogVisible.value ||
    edgeConnectionDialogVisible.value ||
    instanceEditorDialogVisible.value ||
    inspectionModuleDialogVisible.value
  )
})

const notifyMultiFileResults = (
  results,
  { successTitle, partialTitle = 'Partial Import', failTitle = 'Import Failed' }
) => {
  const succeeded = results.filter((r) => r.ok)
  const failed = results.length - succeeded.length
  const fileWord = (n) => `${n} file${n !== 1 ? 's' : ''}`

  if (succeeded.length > 0 && failed === 0) {
    notify.success({ title: successTitle, message: `Loaded from ${fileWord(succeeded.length)}.` })
  } else if (succeeded.length > 0) {
    notify.warning({
      title: partialTitle,
      message: `Loaded from ${fileWord(succeeded.length)}. ${fileWord(failed)} failed.`,
    })
  } else {
    notify.error({ title: failTitle, message: `Failed to load all ${fileWord(failed)}.` })
  }
}

const libraryStore = useLibraryStore()
const sessionMetadataStore = useSessionMetadataStore()
const inspectionModuleStore = useInspectionModuleStore()
const historyStore = useFlowHistoryStore()
const simulationSettingsStore = useSimulationSettingsStore()
const omexStore = useOmexStore()
const bioPiecesStore = useBioPiecesStore()
const viewMode = useViewModeStore()
const pairing = usePiecePairing()
// An edit of the pieces made from the diagram, as the physiology view makes its own: each module left on a piece
// is joined to the neighbours the edit gave it (see usePlacementLinks). Called only by deleteDiagramSelection.
const { editPieces } = usePlacementLinks({
  createInstance: () => createBioInstance,
  connectInstances: () => connectBioInstances,
  disconnectInstances: () => disconnectBioInstances,
})

/**
 * Whether the diagram's selection holds a compartment's, membrane's or tube's module, which is that piece: its Delete
 * then takes the piece and everything on it too (see deleteDiagramSelection), not the diagram's own.
 */
const deletesPieces = computed(() => {
  if (!bioPiecesStore.pieces.length) return false
  const selected = getSelectedNodes.value
  if (!selected.some((node) => node.data?.bioView?.site)) return false
  return piecesOrphanedBy(bioPiecesStore.pieces, nodes.value, selected.map((node) => node.id)).length > 0
})

/**
 * Deletes the diagram's selection as the physiology view's Delete does: the modules, the compartments, membranes and
 * tubes they are, everything that goes with those, and the modules on all of it, asking once when that takes more
 * than was selected; the selected connections too. One undo step.
 *
 * @returns {Promise<void>}
 */
async function deleteDiagramSelection() {
  const pieces = bioPiecesStore.pieces
  const plan = planDeletion(pieces, nodes.value, { instances: getSelectedNodes.value.map((node) => node.id) })
  if (plan.errors.length) {
    notify.error({ title: 'Could not delete the selection', message: plan.errors.join(' ') })
    return
  }
  const message = deletionMessage(plan, {
    pieceName: (id) => pieceNameOf(pieces, nodes.value, id),
    nodeName: (id) => findNode(id)?.data?.name ?? id,
  })
  if (message) {
    const answer = await choose({
      header: 'Delete selection?',
      message,
      severity: 'warning',
      acceptLabel: 'Delete',
      rejectLabel: 'Cancel',
    })
    if (answer !== 'accept') return
  }
  const edgeIds = getSelectedEdges.value.map((edge) => edge.id)
  await deleteInstances(
    plan.going.filter((id) => findNode(id)),
    {
      removeNodes,
      history: historyStore,
      before: async () => {
        if (edgeIds.length) removeEdges(edgeIds)
      },
      after: () => (plan.next ? editPieces(plan.next, 'bio-pieces-remove') : null),
    }
  )
}

/**
 * Pastes what was copied, as the clipboard does, giving each copy of a compartment's module a compartment of its own
 * in the paste's step: a copy is never on the piece its original is (see nodeDataForCopy), and a compartment's module
 * is always a compartment. A copy of a membrane's or tube's module is a card until it is put on one.
 *
 * @param {boolean} [atMouse=false]
 * @returns {Promise<void>}
 */
async function pasteWithPieces(atMouse = false) {
  const pasted = await pasteSelection(atMouse)
  const compartments = new Set(
    topologyOf(bioPiecesStore.pieces)
      .sites.filter((site) => site.kind === 'single' && ['region', 'cytosol'].includes(site.role))
      .map((site) => pieceSiteRef(site.path))
  )
  const ids = (pasted ?? [])
    .filter(({ id, from }) => compartments.has(from?.data?.bioView?.site) && !findNode(id)?.data?.bioView?.site)
    .map(({ id }) => id)
  if (ids.length) pairing.giveCompartments(ids)
}
/** The library tab shown. Build pieces go on the physiology view, so leaving it goes back to the modules. */
const libraryTab = ref('modules')
watch(
  () => viewMode.isBio,
  (isBio) => {
    if (!isBio) libraryTab.value = 'modules'
  }
)
const nodeThemeStore = useNodeThemeStore()
const { isDarkMode } = useColorScheme()
const { settings: appSettings } = useAppSettings()

const toolbarDividers = computed(() => shownToolbarDividers(appSettings))

// The CellDL editor mounts once a CellDL tab first asks for it, and stays.
const { isRequested: isCelldlEditorRequested } = useCelldlEditorHost()

/** MiniMap nodes follow the active node colour theme; uncategorised nodes keep the MiniMap default grey. */
function miniMapNodeColour(node) {
  return (
    categoryColour(nodeThemeStore.activeTheme, node.data?.domainType, isDarkMode.value) ??
    (isDarkMode.value ? '#3f3f46' : '#e2e2e2')
  )
}
const { loadFromInstanceArray } = useLoadFromInstanceArray({ fitViewParams })
const { loadFromCellML } = useLoadFromCellML({ fitViewParams })
const { capture, error: captureError } = useScreenshot()
const { trackEvent } = useGtm()
const { clearWorkspace } = useClearWorkspace()

const helperLineHorizontal = ref(null)
const helperLineVertical = ref(null)
const alignment = ref('edge')

// Settles once registerBuiltInLibrary finishes or fails. Workspace and OMEX loads wait on it, so a loaded
// library always lands after the built-in one, whatever the timing.
let markBuiltInLibraryReady
const builtInLibraryReady = new Promise((resolve) => (markBuiltInLibraryReady = resolve))
const instanceEditorDefaultTab = ref('parameters')
const instanceEditorDialogVisible = ref(false)
const saveDialogVisible = ref(false)
const importDialogVisible = ref(false)
const exportDialogVisible = ref(false)
const replacementDialogVisible = ref(false)
const macroBuilderDialogVisible = ref(false)
const { state: simSettingsDialog, open: openSimSettingsDialog } = useSimSettingsDialog()
const { state: protocolDialog } = useProtocolDialog()
const settingsDialogVisible = ref(false)
const edgeConnectionDialogVisible = ref(false)
const inspectionModuleDialogVisible = ref(false)
const editingInspectionModule = ref(null)
const edgeDialogSourceNode = ref({})
const edgeDialogTargetNode = ref({})
const edgeDialogActiveEdge = ref({})
const edgeDialogSubgraph = ref(new Map())
const edgeDialogOrdinals = ref({ sourceIndex: 0, targetIndex: 0 })
const importDialogRef = ref(null)

const currentEditingNode = ref({
  name: '',
  variables: [],
  mathRef: '',
  moduleRef: '',
  id: '',
  ports: [],
})
const currentImportConfig = ref({})

const activeExportNotification = ref(null)

const mousePosition = ref({ x: 0, y: 0 })

const searchInputRef = ref(null)
const matchListRef = ref(null)
const {
  searchQuery,
  parsedQuery,
  matchCount,
  matchingNodesList,
  currentMatchIndex,
  isSearchFocused,
  showModePicker,
  pickerIndex,
  runSearch,
  clearSearch,
  selectMatch,
  cycleToNextMatch,
  cycleToPreviousMatch,
  pickMode,
  onSearchFocus,
  onSearchBlur,
  onSearchKeydown,
  highlightCss,
} = useWorkspaceSearch({ nodes, findNode, zoomToNode })

/**
 * Names a matched variable with its kind, such as `R (global)`.
 *
 * @param {Object} row
 * @returns {string}
 */
const describeMatchedVariable = (row) => {
  const kind = variableKindLabel(row)
  return kind ? `${row.name} (${kind})` : row.name
}

// Keep the current match in view as the arrows step through a long list.
watch(currentMatchIndex, async () => {
  await nextTick()
  matchListRef.value?.querySelector('.search-match-item.active')?.scrollIntoView?.({ block: 'nearest' })
})

const allNodeNames = computed(() => nodes.value.map((n) => n.data.name))
const somethingAvailable = computed(() => nodes.value.length > 0)
/** Whether there is anything to save or clear: modules, or pieces placed in the physiological view. */
const hasWorkspaceContent = computed(() => somethingAvailable.value || bioPiecesStore.pieces.length > 0)
const somethingSelected = computed(() => getSelectedNodes.value.length > 0)
const hasModelChanged = computed(() => cyrb53(snapshotFlowState()) !== omexStore.archiveHash)

const {
  currentExportMode,
  currentImportMode,
  currentSendMode,
  importMenuItems,
  exportMenuItems,
  sendMenuItems,
  currentExportDisabled,
  currentImportDisabled,
  currentSendDisabled,
  triggerCurrentExport,
  triggerCurrentImport,
  triggerCurrentSend,
} = useImportExportSend({
  nodes,
  edges,
  importDialogVisible,
  exportDialogVisible,
  currentImportConfig,
  onExportConfirm,
  hasModelChanged,
  snapshotFlowState,
  selectedNodeIds: computed(() => getSelectedNodes.value.map((node) => node.id)),
})

const cellMlExportTooltip = computed(() => {
  const prefix = 'The CellML export option is disabled because '
  if (!somethingAvailable.value) {
    return prefix + 'there is nothing to export. Please add some modules to the workspace first.'
  }
  if (currentExportMode.value?.isSelection) return 'Select instances to export them on their own.'
  return 'This should not be shown when CellML export is enabled.'
})

onConnectEnd(() => {
  revertPendingGhostIfUnused()
})

const { copySelection, pasteSelection, selectAllNodes } = useWorkspaceClipboard({ mousePosition, allNodeNames })

const onPaneClick = () => {
  if (searchQuery.value) {
    clearSearch()
  }
}

/** Focuses the search box and selects its text, so typing replaces the last query. */
const focusSearch = () => searchInputRef.value?.focus()

/**
 * Centres the view on a node.
 *
 * @param {string} nodeId
 */
function zoomToNode(nodeId) {
  const node = findNode(nodeId)
  if (!node) return

  const x = node.position.x + (node.dimensions?.width || 0) / 2
  const y = node.position.y + (node.dimensions?.height || 0) / 2
  const zoom = 1.2

  setViewport(
    {
      x: dimensions.value.width / 2 - x * zoom,
      y: dimensions.value.height / 2 - y * zoom,
      zoom: zoom,
    },
    { duration: 300 }
  )
}

function handleClearWorkspace() {
  clearWorkspace()
}

function updateHelperLines(changes, nodes) {
  helperLineHorizontal.value = undefined
  helperLineVertical.value = undefined

  if (changes.length === 1 && changes[0].type === 'position' && changes[0].dragging && changes[0].position) {
    const helperLines = getHelperLines(changes[0], nodes)

    // if we have a helper line, we snap the node to the helper line position
    // this is being done by manipulating the node position inside the change object
    changes[0].position.x = helperLines.snapPosition.x ?? changes[0].position.x
    changes[0].position.y = helperLines.snapPosition.y ?? changes[0].position.y

    // if helper lines are returned, we set them so that they can be displayed
    helperLineHorizontal.value = helperLines.horizontal
    helperLineVertical.value = helperLines.vertical
    alignment.value = helperLines.alignment
  }
}

const addHandle = async (side) => {
  for (const node of getSelectedNodes.value) {
    await addHandleToNode(node.id, side)
  }
}

const suppressedEdgeIds = new Set()

const { onNodeChange, onEdgeChange } = useFlowHistory({
  suppressedEdgeIds,
  indexAddEdge,
  indexRemoveEdge,
  updateHelperLines,
  revertHandlesForEdge,
  reactivateEdgeHandles,
})

const { connectNodes } = useConnect({
  suppressedEdgeIds,
  confirm,
  edgeLineOptions,
  confirmActivation,
  activateHandle,
  revertHandleIfUnused,
  revertHandlesForEdge,
  reactivateEdgeHandles,
  recordEdit,
})

const screenshotDisabled = computed(() => nodes.value.length === 0 && vueFlowRef.value !== null)

const loadCellMLData = async (
  content,
  filename,
  { notify: shouldNotify = true, trackEvents = true, replaceUnits = true } = {}
) => {
  const result = await processCellMLDataInBackground(content)

  if (result.type === 'success') {
    const componentCount = result.components?.length ?? 0
    const unitsCount = result.units.count

    // Register math with the store
    if (componentCount > 0) {
      libraryStore.addMathFile(filename, result.components)
    }

    // Register units with the store
    if (unitsCount > 0) {
      libraryStore.addUnitsFile(
        {
          componentFile: filename,
          model: result.units.model,
        },
        { replace: replaceUnits }
      )
    }

    if (trackEvents) {
      trackEvent('cellml_load_action', {
        category: 'CellML',
        action: 'load_cellml_file',
        label: `Modules: ${componentCount}, Units: ${unitsCount}`,
        file_type: 'cellml',
      })
    }

    if (shouldNotify) {
      if (componentCount > 0 && unitsCount > 0) {
        notify.success({
          title: 'CellML File Loaded',
          message: `Loaded ${componentCount} component${componentCount !== 1 ? 's' : ''} and ${unitsCount} unit${
            unitsCount !== 1 ? 's' : ''
          } from ${filename}.`,
        })
      } else if (componentCount > 0) {
        notify.success({
          title: 'CellML Components Loaded',
          message: `Loaded ${componentCount} component${componentCount !== 1 ? 's' : ''} from ${filename}.`,
        })
      } else if (unitsCount > 0) {
        notify.success({
          title: 'CellML Units Loaded',
          message: `Loaded ${unitsCount} unit${unitsCount !== 1 ? 's' : ''} from ${filename}.`,
        })
      } else {
        notify.info({
          title: 'CellML File Loaded',
          message: `${filename} contained no components or unit definitions.`,
        })
      }
    }

    return { ok: true, componentCount: componentCount, unitsCount: unitsCount }
  } else {
    if (trackEvents) {
      trackEvent('cellml_load_action', {
        category: 'CellML',
        action: 'load_cellml_file',
        label: `Error: encountered ${result.issues.length} error(s)`,
        file_type: 'cellml',
      })
    }
    if (shouldNotify) {
      notify.error({
        title: 'CellML Load Error',
        message: `${result.issues.length} issue${result.issues.length !== 1 ? 's' : ''} found in ${filename}.`,
      })
    }
    console.error('CellML import issues:', result.issues)
    return { ok: false, componentCount: 0, unitsCount: 0 }
  }
}

const { loadCelldlFiles } = useCelldlImport({ confirm })

const { loadCellMLFiles, onDragOver, onFileDragLeave, onDrop, isFileDragOver, dropLoadingMessage } = useCellmlDrop({
  loadCellMLData,
  loadFromCellML,
  rebuildNodeEdgeIndex,
  confirm,
  processImportedOmexArchive,
  onDragOverModule,
  onDropModule,
  libraryReady: builtInLibraryReady,
  planImport: (files) =>
    planNamespaceImport(
      files.map(({ key }) => key),
      {
        store: libraryStore,
        prompt,
        choose,
        incomingFor: (mapKey) =>
          incomingFromCellml(
            files.filter(({ key }) => mapKey(key) !== null).map(({ key, cellml }) => ({ key: mapKey(key), cellml }))
          ),
      }
    ),
})

/**
 * Loads a parsed parameters file: a parameterisation into the default sets, a model file by instance, and a
 * `<variable>_<instance>` CSV (or its rows) onto the nodes it names.
 *
 * @returns {Promise<{fileName: string, ok: boolean, count: number}>} With the stored sets and warnings for the report.
 */
const loadParametersData = async (content, filename, options = {}) => {
  const file = Array.isArray(content) ? { rows: content } : retryCsvAsModule(content ?? { rows: [] })
  if (file.rows) return { fileName: filename, ...(await loadParameterRows(file.rows, filename, options)) }

  const { notify: shouldNotify = true, record = true, namespace } = options
  let result
  try {
    result = await importParameterFile(file, filename, { record, namespace })
  } catch (error) {
    result = { fileName: filename, ok: false, count: 0, error: error.message }
  }
  if (shouldNotify) await notifyParametersReport([result])
  return result
}

/**
 * Shows one report for loaded parameter files, with the sets linked as configs arrived, once those are offered to the
 * instances named after them.
 *
 * @param {Array<Object>} results - From loadParametersData.
 */
async function notifyParametersReport(results) {
  const links = defaultParametersStore.takeRecentLinks()
  const applied = links.length ? await applyLinkedSets(links) : null
  const report = buildParametersReport(results, links, applied)
  if (report) notify(report)
}

const loadParameterRows = async (content, filename, { notify: shouldNotify = true, trackEvents = true } = {}) => {
  try {
    const variableCatalogue = new Set(nodes.value.flatMap((node) => node.data.variables.map((v) => v.name.trim())))

    // A loaded value never changes a row's type; a computed row's value isn't applied.
    const { variablesById, updated: totalLocal, skipped } = applyParametersToNodes(nodes.value, Array.from(content))
    for (const node of nodes.value) {
      if (variablesById.has(node.id)) node.data.variables = variablesById.get(node.id)
    }

    const globalConstants = Array.from(content)
      .filter((entry) => variableCatalogue.has(entry.variable_name.trimEnd()))
      .map((entry) => ({
        ...entry,
        name: entry.variable_name.trimEnd(),
      }))

    globalConstants.forEach((p) => {
      libraryStore.assignGlobalConstant(p.name, p.value, p.units, p.data_reference)
    })

    const totalGlobal = globalConstants.length

    const totalUpdated = totalLocal + totalGlobal

    // Told even when a batch load quiets its other messages, as these values are dropped.
    if (skipped.length) {
      notify.warning({ title: 'Some Parameters Not Applied', message: skippedParametersMessage(skipped) })
    }

    if (shouldNotify && totalUpdated > 0) {
      if (trackEvents) {
        trackEvent('parameters_load_action', {
          category: 'Parameters',
          action: 'load_parameters',
          label: `Parameters: ${totalUpdated}`,
          file_type: 'csv',
        })
      }
      notify.success({
        title: 'Parameters Loaded',
        message: `Loaded ${totalUpdated} parameters from ${filename}.`,
      })
    } else if (shouldNotify && totalUpdated === 0) {
      notify.info({
        title: 'Parameters Not Loaded',
        message: `No new parameters were added from ${filename}.`,
      })
    }
    return { ok: totalUpdated > 0, count: totalUpdated }
  } catch (err) {
    if (shouldNotify) {
      if (trackEvents) {
        trackEvent('parameters_load_action', {
          category: 'Parameters',
          action: 'load_parameters',
          label: `Error: ${err.message}`,
          file_type: 'csv',
        })
      }
      notify.error({
        title: 'Loading Parameters Error',
        message: `Failed to load parameters from ${filename}.`,
      })
    }
    return { ok: false, count: 0 }
  }
}

const loadConfigData = async (content, filename, { notify: shouldNotify = true, replace = false, namespace } = {}) => {
  try {
    const added = libraryStore.addConfigFile(filename, content, { replace, ...(namespace !== undefined && { namespace }) })
    if (shouldNotify && added > 0) {
      notify.success({
        title: 'Configurations Loaded',
        message: `Loaded ${added} configurations from ${filename}.`,
      })
    } else if (shouldNotify && added === 0) {
      notify.info({
        title: 'Configurations Not Loaded',
        message: `No new configurations were added from ${filename}.`,
      })
    }
    return { ok: added > 0, count: added }
  } catch (err) {
    if (shouldNotify) {
      notify.error({
        title: 'Loading Configuration Error',
        message: `Failed to load configurations from ${filename}.`,
      })
    }
    return { ok: false, count: 0 }
  }
}

async function loadFlowSnapshot(fileName, flowSnapshot, parameterData = {}, { notify: shouldNotify = true } = {}) {
  if (!flowSnapshot || !flowSnapshot.nodeData || !flowSnapshot.edges) {
    notify.error({
      title: 'Invalid Flow Snapshot',
      message: 'The provided flow snapshot is missing required nodes or edges data.',
    })
    return
  }

  const snapshotMathLibrary =
    flowSnapshot.mathLibrary && typeof flowSnapshot.mathLibrary === 'object' ? flowSnapshot.mathLibrary : {}

  let nodeNameToIdMap = new Map()
  const globalValues = new Map()
  const skippedParameters = []
  // Convert nodeData to nodes format expected by the workspace.
  const nodes = flowSnapshot.nodeData.map((snapshotNode) => {
    let node = snapshotNode
    // Update variables with parameter data if available.
    if (parameterData[node.data.name]) {
      const paramVars = parameterData[node.data.name]
      const result = applyParameterValues(node.data.variables, (name) =>
        paramVars.find((p) => p.name.trimEnd() === name)
      )
      node.data.variables = result.variables
      skippedParameters.push(...result.skipped.map((name) => ({ nodeName: node.data.name, name })))
    }
    // Resolve math from the snapshot math library. Older snapshots keep values in the math, which
    // move into the node's rows here.
    let nodeMathFromSnapshot =
      node.data?.mathHash in snapshotMathLibrary ? snapshotMathLibrary[node.data.mathHash] : undefined
    if (nodeMathFromSnapshot) {
      const separated = separateNodeParameters([node], [[node.data.mathRef, nodeMathFromSnapshot]])
      node = separated.nodes[0]
      nodeMathFromSnapshot = separated.mathEntries[0][1]
      for (const [name, entry] of separated.globalValues) if (!globalValues.has(name)) globalValues.set(name, entry)
    }

    // Check node math is the same as the math in the library store
    const nodeMath = libraryStore.availableMath.get(node.data.mathRef)
    if (nodeMath) {
      if (nodeMathFromSnapshot && nodeMath !== nodeMathFromSnapshot) {
        notify.warning({
          title: 'Math Mismatch',
          message: `The math for node "${node.data.name}" does not match the math in the library store. The library version will be used.`,
        })
      }
      // Remove imported math payloads from runtime node data once the store value is authoritative.
      delete node.data.mathHash
    } else {
      // Put math from the snapshot into the library store.
      if (nodeMathFromSnapshot) {
        libraryStore.setMathSource(node.data.mathRef, getSnapshotMathSource(flowSnapshot, node.data.mathHash))
        libraryStore.addMath(node.data.mathRef, nodeMathFromSnapshot)
      }
      delete node.data.mathHash
    }
    return node
  })

  // Clear the current workspace before loading the new snapshot without creating
  // an extra history step for the reset itself; the imported graph is then added
  // as one batched history action.
  await clearWorkspace({ recordHistory: false })

  historyStore.startBatch()
  try {
    const newNodes = nodes.map((node) => {
      nodeNameToIdMap.set(node.data.name, node.id)
      const allHandles = normaliseHandleSlots([
        ...node.data.handles,
        ...buildGhostHandles(NUM_GHOST_HANDLES_TOP_BOT, NUM_GHOST_HANDLES_LEFT_RIGHT, node.data.handles),
      ])

      const instance = buildInstance(node.id, node.data.name, node.type, node.data, allHandles, node.position)
      // Its placement and reservoir state, which buildInstance doesn't know about.
      withAnnotationData(instance.data, node.data)
      return instance
    })

    addNodes(newNodes)
    addEdges(flowSnapshot.edges)
    const currentLastSaveName = sessionMetadataStore.lastSaveName
    sessionMetadataStore.setLastSaveName(stripExtension(fileName))
    historyStore.addCommand({
      type: 'update-name',
      undo: () => {
        sessionMetadataStore.setLastSaveName(currentLastSaveName)
      },
      redo: () => {
        sessionMetadataStore.setLastSaveName(stripExtension(fileName))
      },
    })
  } finally {
    historyStore.endBatch()
  }

  notify.success({
    title: 'Flow Snapshot Loaded',
    message: 'The flow snapshot has been successfully loaded into the workspace.',
  })
  if (skippedParameters.length) {
    notify.warning({ title: 'Some Parameters Not Applied', message: skippedParametersMessage(skippedParameters) })
  }

  // globalValues: global constant values taken out of older math, for the caller to seed.
  return { nodeNameToIdMap, globalValues }
}

/**
 * Builds the workspace from an imported OMEX archive.
 *
 * @returns {Promise<string|null>} From drivenSummary: how many connections now use annotation ports.
 */
async function processImportedOmexArchive(archivePayload, result, fileName) {
  await builtInLibraryReady
  const archive = await JSZip.loadAsync(archivePayload)
  const manifestFile = archive.file('manifest.xml')
  const manifestXml = manifestFile ? await manifestFile.async('string') : ''

  const archiveEntries = await readArchiveEntries(archive, result)

  const criticalLocations = [
    result.files?.cellml,
    result.files?.simulationJson,
    result.files?.sedml,
    result.files?.flowSnapshot,
  ].filter(Boolean)

  const cellmlFile = archive.file(result.files?.cellml)

  // A CellML file is required for PhLynx to function properly, this should be validated before this point.
  // We will not do nothing if the CellML file is missing, but we will notify the user.
  if (!cellmlFile) {
    notify.error({
      title: 'Missing CellML File',
      message: `The CellML file ${result.files?.cellml} is missing from the OMEX archive. PhLynx will not be able to load this OMEX archive.`,
    })
    return
  }

  const cellmlContent = await cellmlFile.async('string')
  // Before the workspace loads, so its units resolve from the archive's own units files.
  await registerArchiveUnits(archive, result.otherCellmls, libraryStore)
  let nodeNameToIdMap = new Map()
  if (result.files?.flowSnapshot) {
    // Best case scenario: we have a flow snapshot, which is the most complete representation of the workspace state.
    const flowSnapshotFile = archive.file(result.files.flowSnapshot)
    if (flowSnapshotFile) {
      const flowSnapshot = JSON.parse(await flowSnapshotFile.async('string'))

      const parameters = await loadParametersFromCellMLInBackground(cellmlContent)
      const loaded = await loadFlowSnapshot(fileName, flowSnapshot, parameters.parameters, { notify: false })
      nodeNameToIdMap = loaded?.nodeNameToIdMap

      for (const p of parameters.globalParameters) {
        libraryStore.assignGlobalConstant(p.name, p.value, p.units, p.data_reference)
      }
      // After the CellML globals, and without overwriting, so a global the CellML doesn't set keeps
      // its value from older math.
      for (const [name, { value, units, data_reference }] of loaded?.globalValues ?? []) {
        libraryStore.assignGlobalConstant(name, value, units, data_reference)
      }
    }
  } else if (result.files?.study) {
    // A CUFLynx study: its modules go to the library in the study's namespace, then its module array builds the
    // workspace, seeded with each row's parameterisation, and the study's parameters set the values.
    const study = await readArchiveStudy(archive, result.files.study, result.files.moduleConfigs)
    await registerStudyLibrary(study, {
      loadCellml: (text, key) => loadCellMLData(text, key, { notify: false, trackEvents: false }),
      libraryStore,
      defaultParameters: defaultParametersStore,
    })
    await loadFromInstanceArray({ instances: study.instances }, null, { preferredNamespace: study.namespace })
    if (study.parameters) {
      // The study's globals win over those the parameterisations seeded, without asking.
      for (const [name, { value, units, data_reference }] of study.parameters.globals) {
        libraryStore.assignGlobalConstant(name, value, units, data_reference, true)
      }
      const applied = await loadParametersData({ ...study.parameters, globals: new Map() }, study.parametersName, {
        notify: false,
        record: false,
      })
      study.warnings.push(...(applied.warnings ?? []))
    }
    if (study.warnings.length) notify.warning({ title: 'Study Loaded With Warnings', message: study.warnings.join(' ') })
  } else {
    // Last, and not great, scenario: if we don't have a flow snapshot or module configuration, we can still load the CellML file to build the workspace.
    const importedCellml = await prepareCellmlImport(cellmlContent, result.files.cellml)
    const cellmlPayload = parseCellMLConnections(importedCellml, result.files.cellml)
    await loadCellMLData(importedCellml, result.files.cellml, { notify: false })
    const parameters = await loadParametersFromCellMLInBackground(importedCellml)
    if (!(await loadFromCellML(cellmlPayload, result.files.cellml, parameters))) {
      throw new Error(`${result.files.cellml} has no modules to place.`)
    }
  }

  if (result.files?.simulationJson) {
    const simJsonFile = archive.file(result.files.simulationJson)
    if (simJsonFile) {
      const simData = await extractSimDataFromSimulationJson(await simJsonFile.async('string'), {
        notify: false,
        nodeNameToIdMap,
      })

      if (simData?.plotConfig) {
        simulationSettingsStore.setPlotConfig(simData.plotConfig)
      }

      if (simData?.parameterScanConfig) {
        // Map parameter scan config nodeId and key to use the nodeId from the instance of the node in the workspace.
        const currentParameterScanConfig = simulationSettingsStore.parameterScanConfig
        simulationSettingsStore.setParameterScanConfig({
          ...currentParameterScanConfig,
          ...simData.parameterScanConfig,
        })
      }
    }
  }

  if (result.files?.sedml) {
    const sedmlFile = archive.file(result.files.sedml)
    if (sedmlFile) {
      const simulationSettings = await extractSimDataFromSedml(await sedmlFile.async('string'), result.files.sedml, {
        notify: false,
      })
      const currentSimulationSettings = simulationSettingsStore.simulationSettings
      simulationSettingsStore.setSimulationSettings({
        ...currentSimulationSettings,
        ...simulationSettings,
      })
    }
  }

  // The module side-cars go back to the library; a saved workspace's nodes came back with their ports.
  restoreOmexAnnotations(result.annotations, { libraryStore })
  if (!result.files?.flowSnapshot) {
    const restoredPorts = await buildRestoredPorts(nodes.value, result.annotations?.sidecars, libraryStore)
    restoredPorts.forEach((ports, nodeId) => updateNodeData(nodeId, { ports }))
  }

  // Connections between placed nodes with annotated ports couple through them, as on workspace load.
  await prepareDriving()
  const driven = drivenSummary(driveEdgesNow())

  // Rebuild the edge index so the EdgeConnectionDialog subgraph is correct.
  rebuildNodeEdgeIndex()
  recomputeMissingCouplings()

  await nextTick(fitView(fitViewParams.value))

  const preservedExtras = archiveEntries.filter(({ location }) => !criticalLocations.includes(location))

  const paramsForIdExtra = findParamsForIdExtra(preservedExtras)
  if (paramsForIdExtra) {
    try {
      const rows = parseParamsForId(paramsForIdExtra.entry.payload)
      const { selections, warnings } = resolveParamsForIdRows(rows, nodes.value, libraryStore.getGlobalConstant)
      if (selections.length) {
        let scanConfig = simulationSettingsStore.parameterScanConfig
        for (const selection of selections) scanConfig = putSlider(scanConfig, selection)
        simulationSettingsStore.setParameterScanConfig(scanConfig)
      }
      if (warnings.length) {
        notify.warning({
          title: 'params_for_id.csv',
          message: `${selections.length} slider(s) imported. ${warnings.join(' ')}`,
        })
      }
    } catch (error) {
      notify.warning({ title: 'params_for_id.csv', message: error.message })
    }
  }

  omexStore.setHash(cyrb53(snapshotFlowState()))
  omexStore.setArchive({
    archiveName: fileName,
    archiveType: result.fileType,
    cellmlFileName: result.files?.cellml || DEFAULT_CELLML_FILE_NAME,
    manifestXml,
    extras: preservedExtras,
  })
  return driven
}

/**
 * Runs an import from the import dialog, reporting the parameter sets its configs link once it ends.
 *
 * @param {Map<string, Map<string, Object>>} importPayload - Files by field.
 * @param {(text: string) => void} updateProgress
 */
const onImportConfirm = (importPayload, updateProgress) =>
  holdLinkReports(() => runImportConfirm(importPayload, updateProgress))

async function runImportConfirm(importPayload, updateProgress) {
  // The built-in library loads in the libCellML worker: imports land after it, and CellDL converts against its units.
  await builtInLibraryReady
  if (currentImportMode.value.key === IMPORT_KEYS.INSTANCE_ARRAY) {
    const instanceArrayFiles = importPayload.get(IMPORT_KEYS.INSTANCE_ARRAY)
    const [[instanceArrayKey, instanceData]] = instanceArrayFiles
    const instances = instanceData.payload
    // The namespace the dialog settled for a loose instance array, else its own; its parameter sets go there too.
    const namespace = instanceData.namespace ?? namespaceOfFileKey(instanceArrayKey) ?? undefined
    const parametersFiles = importPayload.get(IMPORT_KEYS.PARAMETER)

    if (!instances || instances.length === 0) {
      notify.warning({
        title: 'Import Aborted',
        message: 'No instance data provided',
      })
      return
    }

    try {
      // Parameterisations go to the default sets before the instances are built from them; values by instance after.
      const parameterResults = []
      const files = [...(parametersFiles ?? [])]
      const isModuleFile = ([, data]) => data?.payload?.kind === 'module'
      for (const [filename, data] of files.filter(isModuleFile)) {
        parameterResults.push(await loadParametersData(data.payload, filename, { notify: false, record: false, namespace }))
      }

      await loadFromInstanceArray(
        { instances },
        (current, total, statusMessage) => {
          if (updateProgress) {
            updateProgress(`${statusMessage || 'Loading instance array...'} (${current}/${total})`)
          }
        },
        { preferredNamespace: namespace || null }
      )

      for (const [filename, data] of files.filter((entry) => !isModuleFile(entry))) {
        parameterResults.push(await loadParametersData(data.payload, filename, { notify: false, record: false }))
      }
      rebuildNodeEdgeIndex()
      // With no parameter files, still reports the sets the configs linked.
      await notifyParametersReport(parameterResults)

      notify.success({
        title: 'Import Complete',
        message: 'Workflow built successfully!',
      })
    } catch (error) {
      notify.error({
        title: 'Import Failed',
        message: error.message,
      })
    }
  } else if (currentImportMode.value.key === IMPORT_KEYS.CELLML_FILE) {
    const entries = [...importPayload.get(IMPORT_KEYS.CELLML_FILE)].map(([name, data]) => ({
      name,
      path: data?.path,
      content: data?.payload,
    }))
    await loadCellMLFiles(entries)
  } else if (currentImportMode.value.key === IMPORT_KEYS.CELLDL_FILE) {
    const entries = [...importPayload.get(IMPORT_KEYS.CELLDL_FILE)].map(([name, data]) => ({
      name,
      content: data?.payload,
    }))
    await loadCelldlFiles(entries)
  } else if (currentImportMode.value.key === IMPORT_KEYS.MODULE_CONFIG) {
    const multiFile = importPayload.size > 1
    const configFiles = [...importPayload.get(IMPORT_KEYS.MODULE_CONFIG)]
    const deps = { store: libraryStore, prompt, choose }
    const plan = await planNamespaceImport(
      configFiles.map(([key]) => key),
      {
        ...deps,
        incomingFor: (mapKey) => ({
          configFiles: configFiles
            .filter(([key]) => mapKey(key) !== null)
            .map(([key, data]) => ({ key: mapKey(key), configs: data?.payload })),
        }),
      }
    )
    const results = []
    for (const [key, data] of configFiles) {
      if (plan.isSkipped(key)) continue
      // A loose config goes to the namespace holding its math, asking only when several do.
      const namespace = await configNamespace(key, data?.payload, deps, plan)
      if (namespace === null) continue
      results.push(
        await loadConfigData(data?.payload, plan.mapKey(key), {
          notify: !multiFile,
          replace: plan.isReplaced(key),
          namespace,
        })
      )
    }
    if (multiFile) {
      notifyMultiFileResults(results, { successTitle: 'Configurations Loaded' })
    }
  } else if (currentImportMode.value.key === IMPORT_KEYS.PARAMETER) {
    // `<variable>_<instance>` CSVs one at a time; the parameterisations together, so the instances they change are
    // confirmed once, as one undo step.
    const files = importPayload.get(IMPORT_KEYS.PARAMETER)
    const results = []
    const sets = []
    for (const [filename, data] of files) {
      const content = data?.payload
      const file = Array.isArray(content) ? { rows: content } : retryCsvAsModule(content ?? { rows: [] })
      if (file.rows) {
        results.push({ fileName: filename, ...(await loadParameterRows(file.rows, filename, { notify: files.size === 1 })) })
      } else sets.push({ file, fileName: filename })
    }
    if (sets.length) {
      try {
        results.push(...(await importParameterFiles(sets)))
      } catch (error) {
        results.push(...sets.map(({ fileName }) => ({ fileName, ok: false, count: 0, error: error.message })))
      }
    }
    if (files.size > 1 || sets.length) await notifyParametersReport(results)
  } else if (currentImportMode.value.key === IMPORT_KEYS.TURTLE) {
    const files = [...importPayload.get(IMPORT_KEYS.TURTLE)].map(([name, data]) => ({ name, ...data?.payload }))
    await importSidecars(files)
  } else if (currentImportMode.value.key === IMPORT_KEYS.OMEX) {
    try {
      const archivePayload = await extractOmexArchive(importPayload, updateProgress)
      const result = await importOmexFile(archivePayload.omex, updateProgress)

      const driven = await processImportedOmexArchive(archivePayload.omex, result, archivePayload.name)

      notify.success({
        title: 'OMEX Import Complete',
        message: driven ? `Workflow built successfully! ${driven}` : 'Workflow built successfully!',
      })
    } catch (error) {
      notify.error({
        title: 'OMEX Import Failed',
        message: error.message,
      })
    }
  }

  if (importDialogRef.value) {
    importDialogRef.value.finishLoading()
  }
}

function onOpenInstanceEditorDialog(eventPayload, tab = eventPayload.defaultTab ?? 'parameters') {
  currentEditingNode.value = {
    ...eventPayload,
  }
  instanceEditorDefaultTab.value = tab
  instanceEditorDialogVisible.value = true
}

function onOpenMacroBuilderDialog() {
  macroBuilderDialogVisible.value = true
}

function onOpenSimSettingsDialog() {
  openSimSettingsDialog()
}

function onOpenSettingsDialog() {
  settingsDialogVisible.value = true
}

async function onInstanceEditConfirm(save) {
  const updatedCount = await saveInstanceEdit(save)
  // Applied with the editor kept open: it reloads from the instance as saved.
  if (save.keepOpen) {
    const node = findNode(save.id)
    if (node) {
      currentEditingNode.value = {
        ...currentEditingNode.value,
        name: node.data.name,
        mathRef: node.data.mathRef,
        variables: node.data.variables,
        ports: node.data.ports,
        handles: node.data.handles,
      }
    }
  }
  notify.success({
    title: 'CellML Updated',
    message: `Updated ${updatedCount} node${updatedCount !== 1 ? 's' : ''} to ${save.mathRef.split(':').pop()}.`,
  })
}

const nodeRefs = ref({})

async function onMacroBuilderGenerate(data) {
  handleMacroGeneration(data)
  macroBuilderDialogVisible.value = false
}

function handleMacroGeneration(macroPayload) {
  // Insert at the center of the current view.
  const screenCenterX = dimensions.value.width / 2
  const screenCenterY = dimensions.value.height / 2

  // We approximate the center by negating the viewport x/y.
  const centerX = (screenCenterX - viewport.value.x) / viewport.value.zoom
  const centerY = (screenCenterY - viewport.value.y) / viewport.value.zoom

  processMacroGeneration(macroPayload, { x: centerX, y: centerY })
}

const nodeEdgeIndex = ref(new Map())

function rebuildNodeEdgeIndex() {
  const map = new Map()

  for (const edge of edges.value) {
    if (!map.has(edge.source)) map.set(edge.source, new Set())
    if (!map.has(edge.target)) map.set(edge.target, new Set())

    map.get(edge.source).add(edge.id)
    map.get(edge.target).add(edge.id)
  }

  nodeEdgeIndex.value = map
}

function indexAddEdge(edge) {
  const index = nodeEdgeIndex.value

  if (!index.has(edge.source)) index.set(edge.source, new Set())
  if (!index.has(edge.target)) index.set(edge.target, new Set())

  index.get(edge.source).add(edge.id)
  index.get(edge.target).add(edge.id)
}

function indexRemoveEdge(change) {
  const edge = findEdge(change.id)
  const source = edge?.source ?? change.source
  const target = edge?.target ?? change.target
  const index = nodeEdgeIndex.value

  index.get(source)?.delete(change.id)
  index.get(target)?.delete(change.id)

  if (index.get(source)?.size === 0) index.delete(source)
  if (index.get(target)?.size === 0) index.delete(target)
}

// Extract subgraph (1 degree of separation from the active edge).
function buildEdgeSubgraph(activeEdge) {
  const adjacentIds = new Set([
    ...(nodeEdgeIndex.value.get(activeEdge.source) || []),
    ...(nodeEdgeIndex.value.get(activeEdge.target) || []),
  ])

  const edgeSubgraph = new Map()
  for (const edgeId of adjacentIds) {
    const edge = findEdge(edgeId)
    if (edge) edgeSubgraph.set(edgeId, detachReactivity(edge))
  }
  return edgeSubgraph
}

function onEdgeDoubleClick({ edge }) {
  const sourceNode = findNode(edge.source)
  const targetNode = findNode(edge.target)

  if (!sourceNode || !targetNode) return

  edgeDialogSubgraph.value = buildEdgeSubgraph(edge)
  edgeDialogOrdinals.value = edgeOrdinals(edge, edges.value)
  edgeDialogSourceNode.value = detachReactivity(sourceNode)
  edgeDialogTargetNode.value = detachReactivity(targetNode)
  edgeDialogActiveEdge.value = detachReactivity(edge)
  edgeConnectionDialogVisible.value = true
}

/**
 * Applies the connection dialog's edit as one undo step, with the module changes its `configs` chose for instances
 * whose ports no longer match their modules, and the store-driving marks it confirmed for the instances they reach.
 */
function onEdgeConnectionConfirm({
  sourceNodeId,
  targetNodeId,
  sourcePorts,
  targetPorts,
  couplings,
  foreignCouplings,
  configs,
  drivenCouplings,
}) {
  savePortEdit({
    type: 'edit-connection',
    ports: [
      [sourceNodeId, sourcePorts],
      [targetNodeId, targetPorts],
    ],
    configs,
    drivenCouplings,
    apply: () => {
      // Couplings edited by hand: a physiology view move never takes these edges away (see isPlacementEdge).
      const activeEdge = findEdge(edgeDialogActiveEdge.value?.id)
      if (activeEdge) {
        activeEdge.data = { ...activeEdge.data, couplings, placement: false }
      }

      // Sibling edges displaced by the user swapping a "taken elsewhere" port.
      for (const [edgeId, updatedCouplings] of Object.entries(foreignCouplings ?? {})) {
        const edge = findEdge(edgeId)
        if (edge) {
          edge.data = { ...edge.data, couplings: updatedCouplings, placement: false }
        }
      }
    },
  })
}

function onOpenReplacementDialog(eventPayload) {
  currentEditingNode.value = {
    ...eventPayload,
  }
  replacementDialogVisible.value = true
}

async function onReplaceConfirm(updatedData) {
  const { id } = currentEditingNode.value
  if (!id) return
  recordEdit({
    type: 'replace-module',
    nodeIds: [id],
    keys: Object.keys(updatedData),
    apply: () => updateNodeData(id, updatedData),
  })
  replacementDialogVisible.value = false
}

function onOpenInspectionModuleDialog(module = null) {
  editingInspectionModule.value = module
  inspectionModuleDialogVisible.value = true
}

function handleCreateInspectionModule(payload) {
  const variableCount = payload.variables.length
  const variableLabel = `${variableCount} variable${variableCount === 1 ? '' : 's'}`

  if (payload.id) {
    inspectionModuleStore.updateModule(payload.id, payload)
    notify.success({
      title: 'Inspection Module Updated',
      message: `"${payload.name}" now uses ${variableLabel}.`,
    })
  } else {
    inspectionModuleStore.addModule(payload)
    notify.success({
      title: 'Inspection Module Created',
      message: `"${payload.name}" now sums ${variableLabel}.`,
    })
  }
}

const contextMenuRef = ref(null)
const contextSidebarRef = ref(null)
// The floating viewer's way back to the Simulation tab, and out of the canvas's way.
const floatingViewer = useFloatingViewer()
floatingViewer.setTabOpener(() => contextSidebarRef.value?.showTab('sim'))
floatingViewer.setSidebarCollapser(() => contextSidebarRef.value?.collapse())
const { run: runSimulation } = useSimulation()
const simulationResultsStore = useSimulationResultsStore()

const paneContextMenuItems = [
  {
    label: 'Create Module',
    action: () => createNewInstanceAtPosition(mousePosition.value.x, mousePosition.value.y),
  },
  {
    label: 'Select All',
    action: () => selectAllNodes(),
  },
  {
    label: 'Fit View',
    action: () => fitView(fitViewParams.value),
  },
  {
    label: 'Route Edges Around Modules',
    action: () => routeAroundModules(getSelectedEdges.value.length ? getSelectedEdges.value : edges.value),
  },
  {
    label: 'Clear Workspace',
    action: () => handleClearWorkspace(),
  },
]

const contextMenuItems = ref(paneContextMenuItems)

function onPaneContextMenu(event) {
  event.preventDefault()
  // Vue Flow stopped doing this in 1.48. The menu closes on any context menu that reaches the document, this one too.
  event.stopPropagation()
  contextMenuItems.value = paneContextMenuItems
  contextMenuRef.value.open(event.clientX, event.clientY)
}

function onNodeContextMenu({ clientX, clientY, id }) {
  contextMenuItems.value = [
    {
      label: 'Replace Module',
      action: () => {
        const node = findNode(id)
        if (!node) return
        onOpenReplacementDialog(node)
      },
    },
    {
      label: simulateLabelFor(id),
      action: () => simulateFromNode(id),
    },
    ...parameterSetMenuFor(id),
  ]
  contextMenuRef.value.open(clientX, clientY)
}

/**
 * Gives a node's "Apply Parameter Set" submenu, in the diagram's menu and the physiology view's: its math's sets, its
 * own checked; none when the math has none.
 *
 * @param {string} id
 * @returns {Array<Object>}
 */
function parameterSetMenuFor(id) {
  const data = findNode(id)?.data
  if (!data?.mathRef) return []
  const defaultRef = libraryStore.availableModules.get(data.moduleRef)?.defaultParameterisation
  return parameterSetMenu(defaultParametersStore.setsFor(data.mathRef), data.parameterisation, defaultRef, (ref) =>
    applySetToNode(id, ref)
  )
}

/**
 * Routes edges around the modules in one undo step, saying when some had no way through.
 *
 * @param {Array<Object>} edgeList
 */
function routeAroundModules(edgeList) {
  const { unrouted } = routeEdgesAroundModules({ findEdge, findNode, nodes: nodes.value, history: historyStore }, edgeList)
  if (unrouted) {
    notify.info({
      title: 'Some Edges Kept Their Route',
      message: `${unrouted === 1 ? 'One edge has' : `${unrouted} edges have`} no way around the modules.`,
    })
  }
}

function onEdgeContextMenu({ event, edge }) {
  event.preventDefault()
  // Otherwise the menu's own document listener takes this right-click as one outside it and closes it.
  event.stopPropagation()
  contextMenuItems.value = [
    { label: 'Edit Couplings', action: () => onEdgeDoubleClick({ edge }) },
    { label: 'Route Around Modules', action: () => routeAroundModules([edge]) },
    ...(getEdgeWaypoints(edge)
      ? [{ label: 'Reset Route', action: () => setEdgeRoute({ findEdge, history: historyStore }, edge.id, undefined) }]
      : []),
  ]
  contextMenuRef.value.open(event.clientX, event.clientY)
}

/**
 * Gets the nodes a node's Simulate menu item runs: its selection, or the node alone when it isn't selected.
 *
 * @param {string} id
 * @returns {string[]}
 */
function simulationScopeFor(id) {
  const selectedIds = getSelectedNodes.value.map((node) => node.id)
  return selectedIds.includes(id) ? selectedIds : [id]
}

/**
 * Names a node's Simulate menu item by what it will run.
 *
 * @param {string} id
 * @returns {string}
 */
function simulateLabelFor(id) {
  const count = simulationScopeFor(id).length
  return count > 1 ? `Simulate Selection (${count})` : 'Simulate Instance'
}

/**
 * Simulates a node's selection, or the node alone, and shows the Simulation tab.
 *
 * @param {string} id
 */
function simulateFromNode(id) {
  const scope = [...simulationScopeFor(id)].sort()
  // The canvas selection becomes what runs, so the Simulation tab doesn't see it as changed.
  if (!getSelectedNodes.value.some((node) => node.id === id)) {
    removeSelectedNodes(getSelectedNodes.value)
    addSelectedNodes([findNode(id)].filter(Boolean))
  }
  contextSidebarRef.value?.showTab('sim')
  simulationResultsStore.scopeMode = 'selection'
  runSimulation(scope)
}

function createNewInstanceAtPosition(clientX, clientY) {
  const module = libraryStore.availableModules.get(NEW_INSTANCE_MODULE_REF)

  const position = screenToFlowCoordinate({ x: clientX, y: clientY })
  createInstanceNode(module, position)
}

/** Where an instance made outside the diagram goes in it: right of the other instances, out of their way. */
function besideInstances() {
  // Nodes made a moment ago aren't measured yet, so they count at a card's usual width.
  const width = (node) => node.dimensions?.width || 220
  return nodes.value.length
    ? {
        x: Math.max(...nodes.value.map((node) => node.position.x + width(node))) + 120,
        y: Math.min(...nodes.value.map((node) => node.position.y)),
      }
    : { x: 0, y: 0 }
}

/**
 * Adds an instance made in the physiological view. In the diagram it goes right of the other
 * instances, out of their way; where it goes in the physiological view is its bioView.
 *
 * @param {Object} moduleData - A library module.
 * @param {Object} bioView - { position } for one put loose; { site } for one made on a site of the pieces; empty
 *   for one then bound to a site.
 * @param {{ name?: string|null }} [options] - name: its instance name, free and sanitised, for the one it would be
 *   given.
 * @returns {string} The new node's id.
 */
function createBioInstance(moduleData, bioView, { name = null } = {}) {
  const extra = { bioView, ...(name && { name }) }
  const { nodeId } = createInstanceNode(moduleData, besideInstances(), [], extra, { centre: false })
  // Placed where it is meant to stay, so history mustn't re-centre the add once it is measured.
  historyStore.lastChangeWasAddSetter(false)
  return nodeId
}

/**
 * Joins instances by the links a physiological view drop makes, each edge coupled as its link is (see
 * linkCouplings). Run inside the drop's history batch; the edges land in it before this resolves.
 *
 * @param {Array<{from: string, to: string, kind: string}>} links - Node ids, from siteLinks.
 * @returns {Promise<number>} How many edges were added.
 */
async function connectBioInstances(links) {
  let added = 0
  for (const { from, to, kind } of links) {
    if (await connectNodes({ source: from, target: to }, { link: kind })) added += 1
  }
  // The edge changes are recorded on the next tick.
  await nextTick()
  // The nodes' places changed, so their other edges between annotated nodes couple anew.
  await driveEdgesAt([...new Set(links.flatMap(({ from, to }) => [from, to]))])
  return added
}

/**
 * Removes the edges a physiological view move left behind (see staleLinks), recorded like any edge removal, and
 * re-derives the couplings of the edges left at their ends, whose places changed. Run inside the move's history
 * batch.
 *
 * @param {Array<string>} edgeIds
 * @returns {Promise<void>}
 */
async function disconnectBioInstances(edgeIds) {
  const gone = edges.value.filter((edge) => edgeIds.includes(edge.id))
  if (!gone.length) return
  removeEdges(gone.map((edge) => edge.id))
  // The removal is recorded on the next tick, and each end's handle turns ghost a tick or two after it: wait them
  // all out, so they land in the move's step and one undo takes the whole move back.
  await new Promise((resolve) => setTimeout(resolve, 0))
  await driveEdgesAt([...new Set(gone.flatMap(({ source, target }) => [source, target]))])
}

/**
 * Re-derives the couplings of the edges at some nodes, whose places may have changed, as a recorded edit (see
 * driveEdgesByAnnotations). Run it inside a history batch to make it part of one undo step.
 *
 * @param {Array<string>} nodeIds
 * @returns {Promise<void>}
 */
async function driveEdgesAt(nodeIds) {
  const edgeIds = findIncidentEdgeIds(nodeIds)
  if (!edgeIds.length) return
  await prepareDriving()
  await recordEdit({
    type: 'add-annotated-ports',
    // Driving an edge may add ports at its far end too.
    nodeIds: [...new Set([...nodeIds, ...findNodesToDrive(edgeIds)])],
    keys: ['ports'],
    edgeIds,
    apply: () => driveEdgesNow({ edgeIds }),
  })
}

function handleAutoLayout() {
  relayoutNodes(nodes.value, edges.value)
  // Every node moved, so hand-placed routes no longer fit.
  clearWaypoints(edges.value)
}

/**
 * Collects all state and processes it into the current export format.
 */
async function onExportConfirm(fileName, handle) {
  if (activeExportNotification.value) {
    activeExportNotification.value.close()
    activeExportNotification.value = null
  }

  const exportMode = currentExportMode.value

  const notification = notify.info({
    title: 'Exporting...',
    message: exportMode.message,
    duration: 0,
  })

  try {
    const finalName = fileName || sessionMetadataStore.lastSaveName

    if (!exportMode.action) {
      throw new Error(`The ${exportMode.label} export isn't implemented yet.`)
    }

    const blob = await exportMode.action(finalName)

    const result = await saveWithDialog(blob, handle, finalName, exportMode.suffix)

    notification.close()

    const exportMessage = exportMode.successMessage
      ? await exportMode.successMessage(blob, finalName)
      : `${exportMode.label} export generated.`

    trackEvent('export_action', {
      category: 'Export',
      action: 'export_model',
      label: `File: ${finalName}`,
      file_type: exportMode.key,
    })

    activeExportNotification.value = notify.success({
      title: 'Export successful!',
      message: exportMessage,
      duration: 0,
    })
  } catch (error) {
    notification.close()
    trackEvent('export_action', {
      category: 'Export',
      action: 'export_model',
      label: `Error: ${error.message}`,
      file_type: exportMode.key,
    })

    notify.error({ title: 'Export failed', message: `${error.message}` })
  }
}

/**
 * Recomputes port-label couplings for edges that have none — e.g. files saved
 * before couplings were introduced, or where edge data was lost on serialisation.
 * Uses the same ordinal-index logic as the live onConnect handler so results
 * are identical to a freshly drawn connection. Might not need in future.
 */
function recomputeMissingCouplings() {
  const nodeMap = new Map(nodes.value.map((n) => [n.id, n]))

  // Normalise ports on every node: migrate legacy field names.
  for (const node of nodes.value) {
    if (!node.data?.ports) continue
    node.data.ports = node.data.ports.map((p) => ({
      ...p,
      multiportType: p.multiportType ?? 'None',
    }))
  }

  // Track inbound/outbound ordinal counts per node, matching buildEdges semantics.
  const sourceOutCount = new Map()
  const targetInCount = new Map()

  for (const edge of edges.value) {
    if (edge.data?.couplings?.length) continue // already has valid couplings

    const sourceNode = nodeMap.get(edge.source)
    const targetNode = nodeMap.get(edge.target)
    if (!sourceNode || !targetNode) continue

    const sourceIndex = sourceOutCount.get(edge.source) ?? 0
    const targetIndex = targetInCount.get(edge.target) ?? 0

    const couplings = resolvePortCouplings(
      sourceNode.data.ports ?? [],
      targetNode.data.ports ?? [],
      sourceIndex,
      targetIndex
    )

    if (couplings.length) {
      edge.data = { ...edge.data, couplings }
    }

    sourceOutCount.set(edge.source, sourceIndex + 1)
    targetInCount.set(edge.target, targetIndex + 1)
  }
}

/**
 * Snapshots the flow (nodes, edges, math and global parameters) as JSON, for OMEX archives and for
 * detecting changes since one was imported.
 *
 * @param {string[]|null} [nodeIds] - Only these nodes and the edges between them, or every node.
 * @returns {string} The snapshot JSON.
 */
function snapshotFlowState(nodeIds = null) {
  const flowState = scopeFlowObject(toObject(), nodeIds)

  const nodeData = flowState.nodes.map((node) => {
    const { handles, ...restData } = node.data ?? {}
    return {
      id: node.id,
      data: {
        ...restData,
        handles: handles?.filter((handle) => handle.variant !== 'ghost') ?? [],
      },
      position: node.position,
      dimensions: node.dimensions,
      type: node.type,
    }
  })
  const { mathLibrary, mathSources } = collectSnapshotMath(nodeData, libraryStore)

  return JSON.stringify({
    id: 'phlynx-flow-snapshot',
    version: PHLYNX_PROJECT_VERSION,
    nodeData,
    edges: flowState.edges,
    mathLibrary,
    // Only with math generated from a source, so a CellML-only snapshot reads as before.
    ...(Object.keys(mathSources).length ? { mathSources } : {}),
    globalParameters: Array.from(libraryStore.globalVariables.entries()),
  })
}

/**
 * Pairs the pieces and modules of a workspace just loaded, outside the history, as none is ever without the other
 * (see pieces/pairing.js), so a workspace saved before then opens whole: each compartment's module on no piece is
 * given a compartment, and each compartment, membrane and tube with no module a new, empty one, named for it.
 *
 * @returns {Promise<void>}
 */
function fillLoadedPieces() {
  return pairing.whilePaused(async () => {
    // The loose modules' kinds, which their sidecars say.
    const loose = nodes.value.filter((node) => !node.data?.bioView?.site && node.data?.mathRef)
    const mathRefs = [...new Set(loose.map((node) => node.data.mathRef))]
    await Promise.all(mathRefs.map((mathRef) => libraryStore.ensureModuleAnnotations(mathRef).catch(() => null)))
    pairing.giveCompartments(piecesOwed(bioPiecesStore.pieces, nodes.value, pairing.kindOf), { record: false })
    fillEmptyPieces()
  })
}

/** Gives each compartment, membrane and tube with no module a new, empty one, outside the history. */
function fillEmptyPieces() {
  const module = libraryStore.availableModules.get(NEW_INSTANCE_MODULE_REF)
  if (!module) return
  for (const site of owedSites(bioPiecesStore.pieces, nodes.value)) {
    const name = placeholderName(
      site.label,
      nodes.value.map((node) => node.data?.name)
    )
    const nodeId = getNextNodeId(nodes.value.map((node) => node.id))
    const extra = { bioView: { site: pieceSiteRef(site.path) }, ...(name && { name }) }
    const { node } = buildInstanceNode(nodeId, module, besideInstances(), [], extra)
    // Set, not added, so the load records no step.
    nodes.value = [...nodes.value, node]
  }
}

const { handleSaveWorkspace, onSaveConfirm, applyWorkspaceState, buildSaveState } = useWorkspaceSaveLoad({
  saveDialogVisible,
  fillOwedModules: fillLoadedPieces,
  nodes,
  edges,
  toObject,
  fromObject,
  setViewport,
  rebuildNodeEdgeIndex,
  recomputeMissingCouplings,
})

/**
 * Reads a JSON file and restores the application state. Clears the file input, so re-picking the
 * same file loads it again.
 */
async function handleLoadWorkspace(event) {
  const file = event?.target ? takeInputFile(event) : event?.raw || event
  if (!file) return

  const apply = async (state) => {
    await builtInLibraryReady
    await applyWorkspaceState(state, { source: 'json' })
  }
  if (await loadWorkspaceFile(file, apply)) {
    sessionMetadataStore.setLastSaveName(stripExtension(file.name))
  }
}

const urlLoaders = createUrlLoaders({
  applyWorkspaceState,
  importOmexFile,
  processImportedOmexArchive,
  libraryReady: builtInLibraryReady,
})

const { load: loadFromUrl, isLoading: isUrlLoading } = useLoadFromUrl()

const handleUndo = () => {
  historyStore.undo()
}

const handleRedo = () => {
  historyStore.redo()
}

/**
 * Runs a capture with nothing selected, so selection outlines, resize grips and highlighted edges
 * stay out of the image, then puts the selection back.
 */
async function withoutSelection(captureFn) {
  const selectedNodes = getSelectedNodes.value.slice()
  const selectedEdges = getSelectedEdges.value.slice()
  selectedNodes.forEach((n) => (n.selected = false))
  selectedEdges.forEach((e) => (e.selected = false))
  await nextTick()
  await new Promise((resolve) => requestAnimationFrame(resolve))
  try {
    return await captureFn()
  } finally {
    selectedNodes.forEach((n) => (n.selected = true))
    selectedEdges.forEach((e) => (e.selected = true))
  }
}

const imageExportTitle = computed(
  () => `Export image (${appSettings.imageExportFormat.toUpperCase()}); format and warnings are in Settings`
)

/**
 * Exports the canvas in the format chosen in Settings. Edit buttons are always hidden, warning badges
 * unless Settings asks for them; hiding (rather than removing) keeps the rest of each card in place.
 */
function doImageExport() {
  return exportImageOf({ root: vueFlowRef.value, viewport: viewport.value })
}

/**
 * Exports one view's canvas. The physiological view's selection follows the diagram's, so
 * withoutSelection clears both.
 *
 * @param {{root: HTMLElement, viewport: Object}} view
 */
async function exportImageOf({ root, viewport: shownViewport }) {
  const format = appSettings.imageExportFormat
  const includeWarnings = appSettings.imageExportWarnings
  return withoutSelection(async () => {
    root.classList.add('image-export')
    root.classList.toggle('image-export--no-warnings', !includeWarnings)

    try {
      await capture(root, { format: format, viewport: shownViewport, includeWarnings, shouldDownload: true })
      if (captureError.value) {
        notify.error({
          title: 'Screenshot error',
          message: 'Something went wrong while taking the screenshot.\n - ' + captureError.value.message,
        })
      }
    } finally {
      root.classList.remove('image-export', 'image-export--no-warnings')
    }
  }).catch((err) => notify.error({ title: 'Image export failed', message: err?.message ?? String(err) }))
}

const handleKeyDown = (event) => {
  if (shouldIgnoreShortcut(event, dialogVisible.value)) return

  const isCtrl = event.ctrlKey || event.metaKey
  const isShift = event.shiftKey

  if (isCtrl && event.key.toLowerCase() === 'c') {
    event.preventDefault()
    copySelection()
  }

  // Pasting places by the diagram's coordinates, so it waits for the diagram.
  if (isCtrl && event.key.toLowerCase() === 'v' && !viewMode.isBio) {
    event.preventDefault()
    pasteWithPieces(true)
  }

  if (isCtrl && event.key.toLowerCase() === 'd' && !viewMode.isBio) {
    event.preventDefault()
    copySelection()
    pasteWithPieces()
  }

  if (isCtrl && event.key.toLowerCase() === 'a') {
    event.preventDefault()
    selectAllNodes()
  }

  if (isCtrl && event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (hasWorkspaceContent.value) handleSaveWorkspace()
  }

  const undoRedoAction = getUndoRedoAction(event)
  if (undoRedoAction === 'undo' && historyStore.canUndo) {
    event.preventDefault()
    handleUndo()
  }
  if (undoRedoAction === 'redo' && historyStore.canRedo) {
    event.preventDefault()
    handleRedo()
  }

  if (isCtrl && event.key.toLowerCase() === 'e' && !currentExportDisabled.value) {
    event.preventDefault()
    triggerCurrentExport()
  }

  if (isCtrl && event.key.toLowerCase() === 'i' && !currentImportDisabled.value) {
    event.preventDefault()
    triggerCurrentImport()
  }

  // A selection holding a piece's module deletes the piece with it, which the diagram's own Delete would not.
  if (!viewMode.isBio && deletesPieces.value && isDeleteKey(event)) {
    event.preventDefault()
    deleteDiagramSelection()
  }

  // The hidden diagram never deletes (see its delete-key-code); in the physiology view the view deletes its
  // selection the diagram's way, unless its menu is open.
  if (viewMode.isBio && isDeleteKey(event) && !bioFlowRef.value?.isMenuOpen) {
    event.preventDefault()
    bioFlowRef.value?.deleteSelection()
  }

  // Search shortcuts
  if (!viewMode.isBio && ((isCtrl && event.key.toLowerCase() === 'f') || (event.key === '/' && !isCtrl && !event.altKey))) {
    event.preventDefault()
    focusSearch()
  }

  if (event.key === 'Escape' && searchQuery.value) {
    clearSearch()
  }
}

async function fetchAndLoadResource(entry, resourceType) {
  try {
    const url = getUrlForResource(entry.path)

    // Fetch resource content
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Failed to fetch ${entry.name}`)

    // Process the response
    const content = await response.text()

    // Load the content
    if (resourceType === 'cellml module' || resourceType === 'cellml units') {
      await loadCellMLData(content, entry.file ?? entry.name, { notify: false, replaceUnits: false })
    } else if (resourceType === 'module config') {
      await loadConfigData(content, entry.name, false)
      // const jsonContent = JSON.parse(content)
      // libraryStore.addConfigFile(jsonContent, entry.name, false)
    } else if (resourceType === 'parameter file') {
      const parsed = await parseParameters(content, entry.name)
      await loadParametersData(parsed, entry.name, { notify: false, record: false })
    }

    return true
  } catch (err) {
    return false
  }
}

const cellmlModules = import.meta.glob('../assets/modules/*.cellml', {
  query: 'raw',
  eager: true,
})

const cellmlUnits = import.meta.glob('../assets/units/*.cellml', {
  query: 'raw',
  eager: true,
})

const moduleConfigs = import.meta.glob('../assets/module_configs/*.json', {
  eager: true,
})

/**
 * Adds the bundled modules, units and configs to the library. Never waits on the network, and
 * never displaces a units file already loaded under the same name, such as a workspace's own units.cellml.
 */
const registerBuiltInLibrary = async () => {
  const promises = []
  for (const [path, content] of Object.entries(cellmlModules)) {
    promises.push(loadCellMLData(content.default, path.split('/').pop(), { notify: false }))
  }

  for (const [path, content] of Object.entries(cellmlUnits)) {
    promises.push(loadCellMLData(content.default, path.split('/').pop(), { notify: false, replaceUnits: false }))
  }

  const results = await Promise.all(promises)
  const successCount = results.filter((result) => result?.ok).length
  const failCount = results.length - successCount

  if (successCount > 0) {
    notify.success({
      title: 'Resource Loading',
      message: `Successfully loaded ${successCount} file${successCount > 1 ? 's' : ''}.`,
    })
  }

  if (failCount > 0) {
    if (successCount > 0) await nextTick()
    notify.warning({
      title: 'Resource Loading',
      message: `${failCount} file${failCount > 1 ? 's' : ''} failed to load.`,
    })
  }

  for (const [path, content] of Object.entries(moduleConfigs)) {
    libraryStore.addConfigFile(path.split('/').pop(), content.default)
  }
}

const hydrateCellmlAndDependents = async () => {
  // Waits on the built-in library too, so manifest entries would land after it.
  const [manifest] = await Promise.all([loadManifest(), builtInLibraryReady])

  // const printPurgeUrl = false
  // if (printPurgeUrl) {
  //   console.log(getPurgedUrlForResource())
  // }

  // const promises = []
  // if (manifest?.modules) {
  //   for (const entry of manifest.modules) {
  //     if (printPurgeUrl) {
  //       console.log(getPurgedUrlForResource(entry.path))
  //     }
  //     promises.push(fetchAndLoadResource(entry, 'cellml module'))
  //   }
  // }

  // if (manifest?.units) {
  //   for (const entry of manifest.units) {
  //     if (printPurgeUrl) {
  //       console.log(getPurgedUrlForResource(entry.path))
  //     }
  //     promises.push(fetchAndLoadResource(entry, 'cellml units'))
  //   }
  // }

  // if (manifest?.parameters) {
  //   for (const entry of manifest.parameters) {
  //     if (printPurgeUrl) {
  //       console.log(getPurgedUrlForResource(entry.path))
  //     }
  //     promises.push(fetchAndLoadResource(entry, 'parameter file'))
  //   }
  // }

  // if (manifest?.configs) {
  //   for (const entry of manifest.configs) {
  //     if (printPurgeUrl) {
  //       console.log(getPurgedUrlForResource(entry.path))
  //     }
  //     promises.push(fetchAndLoadResource(entry, 'module config'))
  //   }
  // }

  // await Promise.all(promises)

  return manifest
}

onMounted(async () => {
  setWorkspaceMounted(true)

  void registerBuiltInLibrary()
    .catch((error) => {
      console.error('Failed to initialize libCellML resources in background:', error)
    })
    .finally(() => {
      markBuiltInLibraryReady()
      // Marks the page once loads and drops can go ahead, which the end-to-end tests wait on.
      document.documentElement.dataset.libraryReady = 'true'
    })

  void hydrateCellmlAndDependents().catch((error) => {
    console.error('Failed to load the resource manifest:', error)
  })

  await loadFromUrl(urlLoaders, (message) => {
    notify.error({ title: 'Failed to load from link', message })
  })
})

const onMouseMove = (event) => {
  mousePosition.value = { x: event.clientX, y: event.clientY }
}

// Canvas shortcuts act only while the canvas shows, not from another page.
useActiveDocumentListeners({ keydown: handleKeyDown, mousemove: onMouseMove })

// Asks before a reload or close loses unsaved work; panels outside this view can save it.
const hasUnsavedChanges = useUnsavedChanges(() => hasWorkspaceContent.value)
const removeUnloadGuard = installUnloadGuard(() => hasUnsavedChanges.value)
const unregisterSaver = registerWorkspaceSaver({
  save: handleSaveWorkspace,
  hasContent: () => hasWorkspaceContent.value,
})

// Keeps a recovery draft of unsaved work, and offers back on the empty canvas the drafts of tabs closed without saving.
const recovery = useWorkspaceRecovery({
  hasUnsavedChanges,
  enabled: () => appSettings.workspaceRecovery,
  // Not over a model a link is opening.
  autoRestore: () => appSettings.restoreAfterReload && !window.location.hash,
  changeSignal: () => historyStore.pointerIndex,
  isEmpty: () => !hasWorkspaceContent.value,
  buildState: buildSaveState,
  describe: () => ({
    name: sessionMetadataStore.lastSaveName === DEFAULT_PROJECT_NAME ? null : sessionMetadataStore.lastSaveName,
    nodeCount: nodes.value.length,
  }),
  applyState: async (state, draft) => {
    await builtInLibraryReady
    await applyWorkspaceState(state, { source: 'recovery' })
    // Saved nowhere yet, and its undo history stayed with the tab it came from.
    historyStore.clear()
    historyStore.markUnsaved()
    if (draft.name) sessionMetadataStore.setLastSaveName(draft.name)
  },
})
// Hidden, once dismissed, until the page is next loaded.
const recoveryDismissed = ref(false)
const showRecovery = computed(
  () =>
    !recoveryDismissed.value && !hasWorkspaceContent.value && !isDragOver.value && recovery.drafts.value.length > 0
)
// The release card waits while unsaved work is on offer: getting that back comes first.
const { holdWhatsNew } = useWhatsNew()
watch(showRecovery, (shown) => holdWhatsNew('recovery', shown), { immediate: true })
onUnmounted(() => holdWhatsNew('recovery', false))

async function onRestoreDraft(id) {
  try {
    await recovery.restore(id)
  } catch (error) {
    notify.error({ title: 'Failed to restore unsaved work', message: error.message })
  }
}

/** How long a discarded draft can be brought back. */
const DISCARD_UNDO_MS = 8000

/** Discards a draft at once, offering for a while to bring it back rather than asking first. */
async function onDiscardDraft(id) {
  let undo
  try {
    undo = await recovery.discard(id)
  } catch (error) {
    notify.error({ title: 'Failed to discard unsaved work', message: error.message })
    return
  }
  if (!undo) return
  let toast = null
  let undone = false
  const onUndo = async () => {
    if (undone) return
    undone = true
    toast?.close()
    try {
      await undo()
    } catch (error) {
      notify.error({ title: 'Failed to bring back unsaved work', message: error.message })
    }
  }
  toast = notify.info({
    title: 'Unsaved work discarded',
    message: markRaw({
      render: () =>
        h('div', { style: 'display: flex; align-items: center; justify-content: space-between; gap: 0.5rem' }, [
          h('span', 'It can be brought back for a few seconds.'),
          h(Button, { label: 'Undo', size: 'small', text: true, 'data-testid': 'recovery-undo', onClick: onUndo }),
        ]),
    }),
    duration: DISCARD_UNDO_MS,
  })
}

onUnmounted(() => {
  setWorkspaceMounted(false)
  removeUnloadGuard()
  unregisterSaver()
})

watch(
  () => route.path,
  (path) => {
    if (path !== '/') {
      toast.removeAllGroups()
    }
  },
  { immediate: true }
)

watch(
  contextSidebarWidth,
  (newWidth) => {
    document.documentElement.style.setProperty('--context-sidebar-width', `${newWidth}px`)
  },
  { immediate: true }
)

</script>

<style scoped>
.library-tabbed {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

/* A segmented switch in the panel header, where the title would be. */
.library-tabs {
  display: flex;
  flex: 0 1 auto;
  min-width: 0;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--p-text-color) 7%, transparent);
}

.library-tab {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-width: 0;
  padding: 0.3rem 0.625rem;
  color: var(--p-text-muted-color);
  background: none;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.library-tab:hover {
  color: var(--p-text-color);
}

.library-tab--active {
  color: var(--p-primary-color);
  background: var(--p-content-background);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--p-text-color) 18%, transparent);
}

/* Too narrow for both names, the tabs show only their icons. */
@container library-header (max-width: 11rem) {
  .library-tab {
    padding: 0.3rem 0.5rem;
  }

  .library-tab-label {
    display: none;
  }
}


.library-tab:focus-visible {
  outline: 2px solid var(--p-primary-color);
  outline-offset: -2px;
}

.library-tab-panel {
  flex: 1 1 auto;
  min-height: 0;
}

.library-tab-panel--scroll {
  overflow-y: auto;
}

.library-build-elsewhere {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.5rem 0.25rem;
  color: var(--p-text-muted-color);
  font-size: 0.875rem;
}

.library-build-elsewhere p {
  margin: 0;
}
</style>

<style>
/* ==========================================================================
   1. App Layout, Header & Sidebar
   ========================================================================== */
.app-layout-container {
  height: 100%;
  display: flex;
  flex-direction: column;
  flex-grow: 1;
  background-color: var(--p-content-background);
  color: var(--p-text-color);
}

.app-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: var(--view-header-height);
  /* Its height whatever the sidebar holds, rather than squeezed by a tall Simulation tab. */
  flex-shrink: 0;
  box-sizing: border-box;
  padding: 0 var(--view-header-padding-x);
  border-bottom: 1px solid var(--p-content-border-color);
  background-color: var(--p-content-background);
}

.p-dark .app-header {
  background-color: var(--p-surface-900);
  border-bottom-color: var(--p-surface-800);
}

.file-uploads,
.file-io-buttons,
.header-right-actions {
  display: flex;
  align-items: center;
}

.app-body-container {
  position: relative;
  display: flex;
  flex-grow: 1;
  min-height: 0;
}

/* ==========================================================================
   2. Workbench Main Canvas
   ========================================================================== */
.workbench-main {
  /* How far in from the right the top-right search box must sit: clear of the open context panel, or of its
     hamburger corner while it is closed. */
  --context-panel-inset: max(
    var(--context-panel-cover, 0px),
    calc(var(--canvas-control-side) + var(--canvas-toggle-size))
  );
  position: relative;
  overflow: hidden;
  min-width: 0;
  min-height: 0;
  padding: 0;
  flex-grow: 1;
}

.dnd-flow {
  position: relative;
  width: 100%;
  height: 100%;
}

/* Hidden rather than removed, so its nodes stay measured while the physiological view is shown.
   Not visibility: vue-flow marks each measured node visible, which would show through. */
.main-flow--hidden {
  opacity: 0;
  pointer-events: none;
}

.bio-flow-layer {
  position: absolute;
  inset: 0;
}

/* Centres the recovery panel on the canvas left showing between the side panels, letting clicks through around it. */
.recovery-layer {
  position: absolute;
  inset: 0 var(--context-panel-cover, 0px) 0 var(--library-panel-width, 0px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 5;
}

.recovery-layer > * {
  pointer-events: auto;
}

/* Tutorial Slate Background for Dark Mode */
.p-dark .workbench-main {
  background-color: #2d3748;
  color: #fffffb;
}

/* Control box library aside adjustment */
.vue-flow__controls {
  transform: translateX(var(--library-panel-width, 0px));
  transition: transform 160ms ease;
}

/* Out from under the floating context panel while it is open. */
.vue-flow__minimap {
  transform: translateX(calc(-1 * var(--context-panel-cover, 0px)));
  transition: transform 160ms ease;
}

/* Vue Flow Edges */
.vue-flow__connection-path,
.vue-flow__edge-path {
  stroke-width: 5px;
}

.vue-flow__edge.selected .vue-flow__edge-path {
  stroke: var(--p-primary-color);
}

.flow-loading-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: color-mix(in srgb, var(--p-content-background, #18181b) 85%, transparent);
  backdrop-filter: blur(4px);
  z-index: 20;
  color: var(--p-text-muted-color, #909399);
  font-size: 20px;
  font-weight: 500;
}

.loading-icon {
  font-size: 22px;
  color: var(--p-primary-color, #409eff);
}

.file-drop-overlay {
  position: absolute;
  inset: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  border: 2px dashed var(--p-primary-color, #409eff);
  border-radius: 8px;
  background: color-mix(in srgb, var(--p-primary-color, #409eff) 8%, transparent);
  color: var(--p-primary-color, #409eff);
  font-size: 18px;
  font-weight: 500;
  pointer-events: none;
  z-index: 20;
}

.file-drop-icon {
  font-size: 32px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.25s ease-in-out;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* ==========================================================================
   3. Vue Flow Elements 
   ========================================================================== */
/* Controls Toolbar Container */
.p-dark .vue-flow__controls {
  background-color: #333;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
}

/* Controls Buttons */
.p-dark .vue-flow__controls-button {
  background-color: #333;
  color: #fffffb;
  fill: #fffffb;
  border: none;
}

/* Hover & Active States (Prevents white background) */
.p-dark .vue-flow__controls-button:hover,
.p-dark .vue-flow__controls-button:active,
.p-dark .vue-flow__controls-button.active {
  background-color: #4d4d4d;
  color: #fffffb;
  fill: #fffffb;
}

/* Disabled Controls Button */
.p-dark .vue-flow__controls-button:disabled {
  background-color: #333;
  color: #fffffb;
  fill: #fffffb;
  opacity: 0.4;
}

/* Nodes */
.p-dark .vue-flow__node {
  background-color: #4a5568;
  color: #fffffb;
}

.p-dark .vue-flow__node.selected {
  background-color: #333;
  box-shadow: 0 0 0 2px var(--p-primary-color);
}

/* Edge Labels */
.p-dark .vue-flow__edge-textbg {
  fill: #292524;
}

.p-dark .vue-flow__edge-text {
  fill: #fffffb;
}

/* ==========================================================================
   4. Search Bar & Highlights
   ========================================================================== */
.workspace-search-container {
  position: absolute;
  /* Level with the panel toggles, which take the same offset. */
  top: var(--canvas-control-top);
  /* Clear of the floating context panel, or of its hamburger while it is closed. */
  right: calc(var(--context-panel-inset, 0px) + 16px);
  z-index: 10;
  width: 15.5rem;
  max-width: calc(100% - 32px - var(--context-panel-inset, 0px));
  transition:
    opacity 0.3s ease,
    width 0.2s ease,
    right 160ms ease;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.workspace-search-container.search-mode-var {
  width: 24rem;
}

.workspace-search-container.search-inactive {
  opacity: 0.5;
}

.workspace-search-container:hover {
  opacity: 1;
}

.search-nav-buttons {
  display: flex;
  gap: 2px;
}

.cursor-pointer {
  cursor: pointer;
}

/* While exporting an image: never the edit controls, and warnings only when Settings asks. */
.image-export .instance-button,
.image-export .delete-handle-popover-btn,
.image-export .vue-flow__resize-control,
.image-export--no-warnings .status-indicator,
.image-export--no-warnings .coupling-edge-warning {
  visibility: hidden !important;
}
</style>
