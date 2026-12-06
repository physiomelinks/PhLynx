import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'

/** A tooltip directive that records each tooltip's text on its element, as `data-tooltip`. */
export const recordingTooltip = {
  mounted: (el, binding) => (el.dataset.tooltip = binding.value),
  updated: (el, binding) => (el.dataset.tooltip = binding.value),
}

/** Stands in for PrimeVue's Dialog: renders its body and footer in place, always open. */
export const DialogStub = { template: '<div><slot /><slot name="footer" /></div>' }

/**
 * Mounts a component with PrimeVue installed ahead of any other plugins the options give.
 *
 * @param {object} component
 * @param {object} [options] Mounting options, as `mount` takes them.
 */
export function mountWithPrime(component, { global = {}, ...options } = {}) {
  return mount(component, { ...options, global: { ...global, plugins: [PrimeVue, ...(global.plugins ?? [])] } })
}
