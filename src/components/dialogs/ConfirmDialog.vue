<template>
  <ConfirmDialog group="app-confirm">
    <template #container="{ message, acceptCallback, rejectCallback, closeCallback }">
      <div class="confirm-container">
        <div class="confirm-body">
          <i :class="['confirm-icon', getIcon(message.severity)]" :style="{ color: getIconColor(message.severity) }" />

          <div class="confirm-text">
            <div class="confirm-header">
              {{ message.header }}
            </div>

            <div class="confirm-message">
              {{ message.message }}
            </div>

            <!-- A prompt's field: a list to pick from, or text with suggestions, where Enter accepts. -->
            <div v-if="message.input" class="confirm-input">
              <Select
                v-if="message.input.choices"
                v-model="message.input.value"
                :options="message.input.choices"
                optionLabel="label"
                optionValue="value"
                class="confirm-input-field"
                autofocus
              />
              <template v-else>
                <InputText
                  v-model="message.input.value"
                  class="confirm-input-field"
                  :list="message.input.suggestions?.length ? 'confirm-input-suggestions' : undefined"
                  autofocus
                  @keydown.enter.prevent="acceptCallback"
                />
                <datalist v-if="message.input.suggestions?.length" id="confirm-input-suggestions">
                  <option v-for="suggestion in message.input.suggestions" :key="suggestion" :value="suggestion" />
                </datalist>
              </template>
              <small v-if="message.input.hint?.(message.input.value)" class="confirm-input-hint">
                {{ message.input.hint(message.input.value) }}
              </small>
            </div>

            <!-- pickEach's rows, a choice for each. -->
            <ul v-if="message.rows?.length" class="confirm-rows">
              <li v-for="row in message.rows" :key="row.key" class="confirm-row">
                <span class="confirm-row-label">{{ row.label }}</span>
                <SelectButton
                  v-model="row.value"
                  :options="row.choices"
                  option-label="label"
                  option-value="value"
                  :allow-empty="false"
                  size="small"
                  :aria-label="row.label"
                />
              </li>
            </ul>

            <!-- A choice's "remember this" box: what the caller does with it is its own -->
            <label v-if="message.remember" class="confirm-remember">
              <Checkbox v-model="message.remember.checked" binary data-testid="confirm-remember" />
              <span>{{ message.remember.label }}</span>
            </label>

            <!-- Issues that name an element link to it: following one closes the dialog first. -->
            <ul v-if="message.issues?.length" class="confirm-issues">
              <li v-for="issue in message.issues" :key="issue.key">
                <button
                  v-if="issue.elementId && message.onIssue"
                  type="button"
                  class="confirm-issue-link"
                  :data-element-id="issue.elementId"
                  :title="`Show ${issue.label} in the diagram`"
                  @click="
                    () => {
                      message.onIssue(issue)
                      closeCallback()
                    }
                  "
                >
                  {{ issue.label }}
                </button>
                <span v-else-if="issue.label" class="confirm-issue-label">{{ issue.label }}</span>
                {{ issue.message }}
              </li>
            </ul>
          </div>
        </div>

        <div class="confirm-actions">
          <!-- With isRejectDefault, rejecting is the primary, focused action, and accepting the secondary one. -->
          <Button
            v-if="message.rejectLabel"
            :label="message.rejectLabel"
            :severity="message.isRejectDefault ? undefined : 'secondary'"
            :outlined="!message.isRejectDefault"
            :autofocus="!!message.isRejectDefault"
            @click="rejectCallback"
          />

          <!-- A third action (choose), resolved before the dialog closes, so closing doesn't reject it. It's the
               primary, focused action, so Enter takes it and never the accept action beside it. -->
          <Button
            v-if="message.extraLabel"
            :label="message.extraLabel"
            autofocus
            @click="
              () => {
                message.extra?.()
                closeCallback()
              }
            "
          />

          <Button
            :label="message.acceptLabel || 'OK'"
            :severity="getButtonSeverity(message.severity)"
            :outlined="!!message.isRejectDefault || !!message.extraLabel"
            @click="acceptCallback"
          />
        </div>
      </div>
    </template>
  </ConfirmDialog>
</template>

<script setup lang="ts">
import ConfirmDialog from 'primevue/confirmdialog'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'

// The icon colours read from PrimeVue's own theme tokens (with sensible fallbacks) rather than hardcoded Tailwind
// palette classes, so they track whatever preset/colors the app is actually themed with, and update automatically
// with PrimeVue's dark-mode class toggle instead of depending on Tailwind's separate dark: variant config staying in
// sync with it.
const SEVERITY_STYLES = {
  error: { icon: 'pi pi-times-circle', colour: 'var(--p-red-500, #ef4444)', button: 'danger' },
  warning: { icon: 'pi pi-exclamation-triangle', colour: 'var(--p-orange-500, #f97316)', button: 'warning' },
  success: { icon: 'pi pi-check-circle', colour: 'var(--p-green-500, #22c55e)', button: 'success' },
  info: { icon: 'pi pi-info-circle', colour: 'var(--p-blue-500, #3b82f6)', button: 'primary' },
}

// Any other severity, or none, shows as info.
const stylesOf = (severity?: string) =>
  severity && Object.hasOwn(SEVERITY_STYLES, severity) ? SEVERITY_STYLES[severity] : SEVERITY_STYLES.info

const getIcon = (severity?: string) => stylesOf(severity).icon
const getIconColor = (severity?: string) => stylesOf(severity).colour
const getButtonSeverity = (severity?: string) => stylesOf(severity).button
</script>

<style scoped>
.confirm-input {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
}

.confirm-remember {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  font-size: 0.875rem;
  color: var(--p-text-color);
  cursor: pointer;
}

.confirm-rows {
  max-height: 14rem;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  font-size: 0.875rem;
}

.confirm-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
}

.confirm-row + .confirm-row {
  margin-top: 6px;
}

.confirm-row-label {
  font-weight: 600;
  overflow-wrap: anywhere;
  color: var(--p-text-color);
}

.confirm-input-field {
  width: 100%;
}

.confirm-input-hint {
  color: var(--p-text-muted-color);
}

.confirm-container {
  width: min(92vw, 420px);
  border-radius: 8px;
  padding: 24px;
  border: 1px solid var(--p-content-border-color, #e5e7eb);
  background: var(--p-content-background, #ffffff);
  box-shadow: var(--p-overlay-modal-shadow, 0 4px 24px rgba(0, 0, 0, 0.15));
}

.confirm-body {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.confirm-icon {
  font-size: 1.5rem;
  line-height: 1;
}

.confirm-text {
  min-width: 0;
  flex: 1;
}

.confirm-header {
  font-size: 1.125rem;
  font-weight: 600;
  color: var(--p-text-color, #18181b);
}

.confirm-message {
  margin-top: 8px;
  font-size: 0.875rem;
  white-space: pre-wrap;
  color: var(--p-text-muted-color, #52525b);
}

.confirm-issues {
  max-height: 14rem;
  margin: 8px 0 0;
  padding-left: 18px;
  overflow-y: auto;
  font-size: 0.875rem;
  overflow-wrap: anywhere;
  color: var(--p-text-muted-color, #52525b);
}

.confirm-issues li + li {
  margin-top: 4px;
}

.confirm-issue-link,
.confirm-issue-label {
  margin-right: 6px;
  font-weight: 600;
}

.confirm-issue-link {
  padding: 0;
  border: none;
  border-radius: 2px;
  background: none;
  font: inherit;
  font-weight: 600;
  color: var(--p-primary-color);
  cursor: pointer;
}

.confirm-issue-link:hover {
  text-decoration: underline;
}

.confirm-issue-link:focus-visible {
  outline: 2px solid var(--p-primary-color);
  outline-offset: 2px;
}

.confirm-actions {
  margin-top: 24px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
