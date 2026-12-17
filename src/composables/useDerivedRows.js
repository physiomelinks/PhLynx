import { computed, watch } from 'vue'

import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { useLibraryStore } from '../stores/libraryStore'
import { useProtocolStore } from '../stores/protocolStore'
import { derivedRowUpdates } from '../utils/parameters/derivedRows'
import { notify } from '../utils/notify'

/**
 * Keeps each derived row at the value its CellML derivation computes: whenever an input row, a global constant, a
 * derivation's own parameter, the obs_data or the derivations change, the rows they set are rewritten. The value
 * follows its inputs, so it takes no undo step of its own. A derivation that cannot be evaluated keeps its rows'
 * stored values, and is reported once for each new reason.
 *
 * @param {Object} deps
 * @param {import('vue').Ref<Array>} deps.nodes - Workspace nodes.
 */
export function useDerivedRows({ nodes }) {
  const defaults = useDefaultParametersStore()
  const libraryStore = useLibraryStore()
  const protocolStore = useProtocolStore()

  const updates = computed(() =>
    defaults.derivations.size
      ? derivedRowUpdates(nodes.value, {
          derivations: defaults.derivations,
          ownParameters: defaults.derivationParameters,
          globalConstant: libraryStore.getGlobalConstant,
          obsDocument: protocolStore.source?.document,
          libraryUnits: libraryStore.unitDefinitions,
        })
      : null,
  )

  let reported = ''
  watch(
    updates,
    (result) => {
      if (!result) return
      for (const node of nodes.value) {
        if (result.variablesById.has(node.id)) node.data.variables = result.variablesById.get(node.id)
      }
      const warnings = result.warnings.join('\n')
      if (warnings && warnings !== reported) notify.warning({ title: 'Derivations', message: warnings })
      reported = warnings
    },
    { immediate: true },
  )
}
