import { createApp, watch } from 'vue'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Ripple from 'primevue/ripple'
import ConfirmationService from 'primevue/confirmationservice'
import ToastService from 'primevue/toastservice'
import GlossaryLink from './components/GlossaryLink.vue'
import { vHint, vTooltip } from './directives/tooltip'

import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/minimap/dist/style.css'
import '@vue-flow/node-resizer/dist/style.css'
import '@vue-flow/controls/dist/style.css'
import 'markdown-it-github-alerts/styles/github-colors-light.css'
import 'markdown-it-github-alerts/styles/github-colors-dark-class.css'
import 'markdown-it-github-alerts/styles/github-base.css'
import 'primeicons/primeicons.css'
import '@physiomelinks/protocol-kit/editor.css'
import '@opencor/plot/style.css'

import './assets/style.css'
import './assets/main.css'
import './assets/changelog-contributors.css'
import './assets/sanitisewarning.css'

import router from './router'
import { useNodeThemeStore } from './stores/nodeThemeStore'
import App from './App.vue'
import { waitForIsolationReload } from './utils/isolation'
import { applyAccentColour, createThemePreset } from './utils/themePreset'
import { libopencor, loadLibOpenCOR } from './services/simulation/libopencorLoader'
import { initAnalytics } from './composables/useGA4'
import { lookupTerm } from './services/ontology/ols'
import { lookUpMissingLabels } from './services/ontology/termCache'
import { useAppSettings } from './composables/useAppSettings'

// The first visit reloads once to install the isolation service worker; starting the app before that
// would load anything it was opened with twice.
waitForIsolationReload().then(() => {
  // Terms read from side-cars show their names: each ChEBI or GO label not yet known is looked up on OLS.
  lookUpMissingLabels(lookupTerm)
  const app = createApp(App)
  const pinia = createPinia()
  const { settings } = useAppSettings()

  // Setup GTag before the first page view.
  initAnalytics()

  app.use(pinia)
  app.use(router)
  app.use(PrimeVue, {
    ripple: true,
    theme: {
      preset: createThemePreset(settings.accentColour),
      options: {
        darkModeSelector: '.p-dark',
        cssLayer: {
          name: 'primevue',
          /* Add this strict order for Tailwind v4 compatibility */
          order: 'theme, base, primevue, utilities',
        },
      },
    },
  })
  app.use(ConfirmationService)
  app.use(ToastService)
  app.directive('tooltip', vTooltip)
  app.directive('hint', vHint)
  app.directive('ripple', Ripple)
  app.component('GlossaryLink', GlossaryLink)
  app.provide('$libopencor', libopencor)
  app.mount('#app')

  // The Accent colour setting recolours the app as soon as it is chosen.
  watch(() => settings.accentColour, applyAccentColour)

  // In the background, so the simulator is ready by the time it's needed; nothing waits for it here.
  loadLibOpenCOR()

  // Shared node colour themes load in the background; the built-in theme covers first paint.
  useNodeThemeStore(pinia).init()
})
