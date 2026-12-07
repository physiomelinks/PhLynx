/** The library's global constants: values every instance can read by name, saved with the workspace. */

import { computed, ref } from 'vue'

/**
 * The global constants' state and actions, as the library store composes them.
 *
 * @returns {Object} globalConstants (internal), globalVariables, and the actions.
 */
export function createGlobalConstants() {
  const globalConstants = ref(new Map())

  function resetGlobalConstants() {
    globalConstants.value.clear()
  }

  function assignGlobalConstant(variableName, value, units, data_reference, overwrite = false) {
    if (globalConstants.value.has(variableName) && overwrite === false) return
    globalConstants.value.set(variableName, { value, units, data_reference })
  }

  function getGlobalConstant(variableName) {
    return globalConstants.value.get(variableName)
  }

  function removeGlobalConstant(variableName) {
    globalConstants.value.delete(variableName)
  }

  function cleanupUnusedGlobalConstants(activeNodes) {
    if (globalConstants.value.size === 0) return []

    const activeVariableNames = new Set()
    activeNodes.forEach((node) => {
      node.data?.variables?.forEach((variable) => {
        if (variable.name) {
          activeVariableNames.add(variable.name.trim())
        }
      })
    })

    const removedConstants = []
    for (const [key, value] of globalConstants.value.entries()) {
      if (!activeVariableNames.has(key)) {
        removedConstants.push({ name: key, ...value })
        globalConstants.value.delete(key)
      }
    }

    return removedConstants
  }

  const globalVariables = computed(() => globalConstants.value)

  return {
    globalConstants,
    globalVariables,
    resetGlobalConstants,
    assignGlobalConstant,
    getGlobalConstant,
    removeGlobalConstant,
    cleanupUnusedGlobalConstants,
  }
}
