import { ref } from 'vue'

import { readStored, writeStored } from '../utils/storage'

const STORAGE_KEY = 'phlynx-color-scheme'

function getInitialDarkMode() {
  if (typeof window === 'undefined') return false

  const stored = readStored(STORAGE_KEY)
  if (stored !== null) return stored === 'dark'

  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

function applyDarkMode(value) {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('p-dark', value)
}

const isDarkMode = ref(getInitialDarkMode())
applyDarkMode(isDarkMode.value)

function setDarkMode(value) {
  isDarkMode.value = value
  applyDarkMode(value)
  writeStored(STORAGE_KEY, value ? 'dark' : 'light')
}

function toggleDarkMode() {
  setDarkMode(!isDarkMode.value)
}

export function useColorScheme() {
  return { isDarkMode, toggleDarkMode, setDarkMode }
}