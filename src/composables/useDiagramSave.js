/**
 * How an instance editor's save takes in an edited diagram: converting it into the math the save writes, asking about
 * its errors, warnings and the units it changes, and carrying the instance's values over to the regenerated math's
 * rows.
 */

import { ref } from 'vue'

import { issueItems } from '../services/celldl/issues'
import { areModelsEquivalentInBackground } from '../services/libcellml/modelQueries'
import { analyzeMathXml } from '../services/math/analyzeMath'
import { renameRows } from '../services/math/reconcileRows'
import { separateParameters } from '../services/math/separateParameters'
import {
  declaredUnits,
  findUnitRescales,
  formatFactor,
  isIdentityFactor,
  rescaleRows,
  rescaleValues,
  withInitialiserRescales,
} from '../services/math/unitRescale'
import { groupingUnitsAfterSave } from '../services/userModules'
import { notify } from '../utils/notify'
import { areUnitsModelsEquivalent, mergeUnitDefinitions } from '../utils/units'
import { isEmpty, isNumericLiteral } from '../utils/variables'

/**
 * The diagram's part of a save.
 *
 * @param {Object} options
 * @param {Object} options.store - The library store.
 * @param {Object} options.module - The module as edited: `mathRef` and `componentName` (refs of the instance's math),
 *   `format` (ref of the module's format, from services/moduleFormats) and `isDiagramDirty` (ref).
 * @param {Object} options.values - The instance's values: `rows` (ref of the parameter rows), `pendingValues` (ref of
 *   the values typed for variables the diagram has yet to be saved with), `savedDefaults` (ref of the module's values
 *   as saved), `trackedNames` (ref of the plotted variables' names, see useMathSession), `applyToAll` and
 *   `siblingCount` (refs), which the rescale question words its message by.
 * @param {Object} options.target - From useComponentSaveTarget: `renamedDiagramComponent`, `newComponentFile`,
 *   `overwritableDiagram`, `isComponentNameTaken`, `promptComponentSaveAs` and `handleMathOverwrite`.
 * @param {Object} options.diagram - `celldlHost` (from useCelldlEditorHost) and `showIssueInDiagram`, which an issue's
 *   link follows.
 * @param {Object} options.editor - `requestId()`, the editor's current load, and `isOpen()`, so a conversion the
 *   editor closed or reloaded during is dropped.
 * @param {Object} options.dialogs - The confirm dialog's `alert` and `confirm`.
 * @returns {{isConverting: import('vue').Ref<boolean>, stageDiagram: Function, applyCelldlValues: Function,
 *   renameCelldlRows: Function, confirmUnitRescales: Function, rescaleInstanceValues: Function}}
 */
export function useDiagramSave({ store, module, values, target, diagram, editor, dialogs }) {
  const { mathRef: instanceMathRef, componentName, format: moduleFormat, isDiagramDirty } = module
  const { rows: parameterRows, pendingValues, savedDefaults, trackedNames, applyToAll, siblingCount } = values
  const {
    renamedDiagramComponent,
    newComponentFile,
    overwritableDiagram,
    isComponentNameTaken,
    promptComponentSaveAs,
    handleMathOverwrite,
  } = target
  const { celldlHost, showIssueInDiagram } = diagram
  const { requestId: currentRequestId, isOpen } = editor
  const { alert, confirm } = dialogs

  /** Whether a save is converting the diagram, which takes a moment. */
  const isConverting = ref(false)

  /**
   * Checks whether a diagram's conversion gives its module's stored math and units, compared as the math's dirty check
   * does, so the edit changed only the diagram, e.g. its layout. Values are left out: the module keeps its defaults.
   *
   * @param {string} math - The converted component's math.
   * @param {{componentFile: string, model: string|null}} units - Its grouping's units after the save.
   * @returns {Promise<boolean>}
   */
  async function isDiagramOnlyChange(math, units) {
    const storedMath = store.availableMath.get(instanceMathRef.value)
    if (!storedMath || !(await areModelsEquivalentInBackground(storedMath, separateParameters(math).math))) return false
    const storedUnits = store.availableUnits.find((file) => file.componentFile === units.componentFile)?.model ?? null
    return areUnitsModelsEquivalent(storedUnits, units.model)
  }

  /**
   * Converts the diagram, when edited since it was opened or saved, into the math this save writes. Errors stop the
   * save, keeping the stored math and diagram, with the elements they name highlighted; warnings ask first. The
   * template's diagram, and a diagram whose component is renamed, is a new component, named first so its CellML is, under
   * a new documentUri: the template's in the CellDL user modules grouping, a renamed one's in its module's grouping
   * (newComponentFile), leaving its module, diagram and units as they are. The grouping's modules share its units
   * (groupingUnitsAfterSave). A diagram
   * saved under its module's name, or renamed to another diagram's module's (overwritableDiagram), overwrites that, or is
   * converted again as a new component, asking once it converts. One saved under its module's name that gives the
   * stored math and units (isDiagramOnlyChange) replaces only the module's diagram, without asking.
   *
   * @param {{newName?: string|null, isWarned?: boolean}} [options] - A new component's name, chosen instead of
   *   overwriting, and whether its warnings were already accepted.
   * @returns {Promise<{mathRef: string, math: string|null, layout?: Object|null, source: Object, units: Object|null, isEditorDocument: boolean}|null|false>}
   *   Where the generated math goes, the math and its sections' text layout, its source and its grouping's units (a null
   *   model when none), and whether the editor shows the source's document as it is; null math and units when only the
   *   diagram changed; null when the diagram is unchanged; false when the save stops.
   */
  async function stageDiagram({ newName = null, isWarned = false } = {}) {
    let name = newName ?? renamedDiagramComponent() ?? componentName.value
    const isRenamed = name !== componentName.value
    if (!isDiagramDirty.value && !isRenamed) return null
    const stored = store.getMathSource(instanceMathRef.value)
    const requestId = currentRequestId()
    let document, result
    // The grouping the diagram's live conversion named its units against too (diagramPreviewRef).
    let file = newComponentFile(true)
    let documentUri = stored?.documentUri
    let isEditorDocument = true
    // Another diagram's module this renamed one may overwrite, its source replaced by this diagram.
    let overwriteRef = null
    isConverting.value = true
    try {
      if (isDiagramDirty.value) {
        const comparison = await celldlHost.compareWithBaseline()
        if (!comparison.isChanged && !isRenamed) return null
        document = comparison.document
      } else {
        // Only renamed: the stored diagram is copied, whether or not the editor has opened it.
        document = stored.document
        isEditorDocument = false
      }
      if (!stored || isRenamed) {
        isConverting.value = false
        overwriteRef = isRenamed && !newName ? overwritableDiagram(name) : null
        const taken = isRenamed && !newName && !overwriteRef && isComponentNameTaken(name, { file })
        if (!stored || taken) {
          const renamed = await promptComponentSaveAs(
            stored
              ? `${taken} Save your diagram as a new component under another name.`
              : `"${name}" is the template new instances start from. Save your diagram as a new component instead.`,
            { file, ...(stored && { initialName: name }) },
          )
          if (!renamed) return false
          name = renamed
        }
        isConverting.value = true
        const { mintDocumentUri } = await import('../services/celldl/documentUri.js')
        documentUri =
          (overwriteRef && store.getMathSource(overwriteRef)?.documentUri) || mintDocumentUri(`${file}:${name}`)
        // A diagram naming its model under its own absolute IRI is read under that, so it's renamed to the new one.
        if (stored?.documentUri && document?.includes(stored.documentUri)) {
          document = document.split(stored.documentUri).join(documentUri)
          isEditorDocument = false
        }
      }
      const { convertCelldl, knownUnitsForModule } = await import('../services/celldl/convert.js')
      result = await convertCelldl(document, {
        documentUri,
        componentName: name,
        knownUnits: knownUnitsForModule(store, `${file}:${name}`),
      })
    } catch (error) {
      console.error('CellDL conversion failed:', error)
      notify.error({ message: `The diagram can't be converted: ${error.message}` })
      return false
    } finally {
      isConverting.value = false
    }
    // The dialog closed, or opened another instance, while the diagram converted.
    if (requestId !== currentRequestId() || !isOpen()) return false
    // Only the module's own component becomes its math, as on import.
    const component = result.components?.find((candidate) => candidate.name === name)
    const errors =
      result.ok && !component ? [{ message: `The diagram's CellML has no component named ${name}` }] : result.errors
    // Where issues' element labels come from: the conversion's manifest, else the diagram's annotations.
    const labelSources = { elements: result.elements, annotations: celldlHost.annotations.value }
    if (errors.length) {
      celldlHost.highlight(errors.map((issue) => issue.elementId).filter(Boolean))
      // An issue naming an element links to it: following the link closes this and shows the element.
      let followed = null
      await alert({
        header: moduleFormat.value.editorTab.errorHeader,
        message: "The diagram can't be converted, so nothing was saved:",
        issues: issueItems({ errors }, labelSources),
        onIssue: (issue) => (followed = issue),
        severity: 'error',
      })
      if (followed) showIssueInDiagram(followed)
      return false
    }
    if (result.warnings.length && !isWarned) {
      let followed = null
      const proceed = await confirm({
        header: 'Diagram Warnings',
        message: 'The diagram converted with warnings. Save it anyway?',
        issues: issueItems({ warnings: result.warnings }, labelSources),
        // Following a warning's link cancels the save.
        onIssue: (issue) => (followed = issue),
        severity: 'warning',
        acceptLabel: 'Save',
        rejectLabel: 'Cancel',
      })
      if (followed) showIssueInDiagram(followed)
      if (!proceed) return false
    }
    const source = {
      ...(overwriteRef ? store.getMathSource(overwriteRef) : stored),
      format: moduleFormat.value.id,
      document,
      documentUri: result.documentUri,
      elements: result.elements,
      generator: result.generator,
      frameworkVersion: result.frameworkVersion,
    }
    // A diagram with no units of its own drops any its module had, keeping those its grouping's other modules use.
    const units = groupingUnitsAfterSave(store, `${file}:${name}`, result.unitsModel)
    const isOwnModule = stored && !isRenamed && store.availableMath.has(instanceMathRef.value)
    // Only the diagram changed, so its module keeps its math, and the instances on it theirs.
    if (isOwnModule && !overwriteRef && (await isDiagramOnlyChange(component.math, units))) {
      return { mathRef: instanceMathRef.value, math: null, source, units: null, isEditorDocument }
    }
    // Saved under its module's name, it overwrites it, or is converted again as a new component, as CellML is saved.
    if (overwriteRef || isOwnModule) {
      const choice = await handleMathOverwrite(name, { file, mathRef: overwriteRef ?? instanceMathRef.value })
      if (!choice) return false
      if (choice.name) return stageDiagram({ newName: choice.name, isWarned: true })
    }
    return {
      mathRef: `${file}:${name}`,
      math: component.math,
      // Its sections' headings, for the CellML Text tab.
      layout: result.layout ?? null,
      source,
      units,
      isEditorDocument,
    }
  }

  /**
   * Gives a diagram's rows the values typed in the Parameters tab for variables they lacked before the save, and blank
   * rows the diagram's values, as a blank value follows them.
   *
   * @param {{isStaged: boolean}} options - Whether the save converts the diagram, whose values blank rows then took.
   */
  function applyCelldlValues({ isStaged }) {
    const pending = pendingValues.value
    const defaults = savedDefaults.value
    parameterRows.value.forEach((row) => {
      // A blank pending value is a renamed row's, which the conversion already gave the diagram's value.
      if (pending.has(row.name)) {
        if (pending.get(row.name) !== '') row.value = pending.get(row.name)
      } else if (!isStaged && isEmpty(row.value) && defaults.has(row.name)) row.value = defaults.get(row.name)
    })
  }

  /**
   * Renames this instance's rows, and the plotted variables it follows, for the variables a diagram edit renamed, so
   * their values go with them. Values typed for the new names replace the old names' values, a blank one with the
   * diagram's.
   *
   * @param {Map<string, string>} renames - Each old name to its new one (variableRenames).
   */
  function renameCelldlRows(renames) {
    if (!renames.size) return
    const pending = pendingValues.value
    parameterRows.value = renameRows(parameterRows.value, renames).map((row) =>
      pending.has(row.name) ? { ...row, value: pending.get(row.name) } : row,
    )
    trackedNames.value = trackedNames.value.map((entry) => ({ ...entry, name: renames.get(entry.name) ?? entry.name }))
  }

  /**
   * Finds the variables a regenerated math gives compatible new units, e.g. a diagram switched to Cellular gives
   * `mole` rows `fmol`, so their values are rescaled to keep the quantities they were; values are numbers in their
   * row's units, so would otherwise change by the factor. A rescale that changes a value this instance or the module
   * holds is confirmed first.
   *
   * @param {{mathRef: string, math: string, units: Object|null}} staged - stageDiagram's.
   * @param {Map<string, string>} renames - The variables the diagram edit renamed.
   * @param {Map<string, string>} defaults - The module's defaults before the save, under their old names.
   * @returns {Promise<Array<Object>|null>} findUnitRescales', with initialisers, or null when the save stops.
   */
  async function confirmUnitRescales(staged, renames, defaults) {
    const fromUnits = declaredUnits(analyzeMathXml(store.availableMath.get(instanceMathRef.value) ?? ''), renames)
    const toUnits = declaredUnits(analyzeMathXml(staged.math))
    // The new units are those the save writes: its grouping's file first, then the library's others.
    const ownFile = staged.units?.componentFile
    const toModels = [
      ...(staged.units?.model ? [staged.units.model] : []),
      ...store.availableUnits.filter((file) => file.componentFile !== ownFile).map((file) => file.model),
    ]
    const rows = renameRows(parameterRows.value, renames)
    const rescales = withInitialiserRescales(
      findUnitRescales(fromUnits, toUnits, { from: store.unitDefinitions, to: mergeUnitDefinitions(toModels) }),
      rows,
    )
    // Only values change, so only variables holding one are listed.
    const valued = new Set([
      ...rows.filter((row) => isNumericLiteral(row.value)).map((row) => row.name),
      ...[...defaults].filter(([, value]) => isNumericLiteral(value)).map(([name]) => renames.get(name) ?? name),
    ])
    const changed = rescales.filter((rescale) => !isIdentityFactor(rescale.factor) && valued.has(rescale.name))
    if (!changed.length) return rescales
    const whose =
      staged.mathRef === instanceMathRef.value
        ? 'every instance of the module has its values'
        : applyToAll.value && siblingCount.value
          ? 'this instance and those it applies to have their values'
          : "this instance's values are"
    const proceed = await confirm({
      header: 'Units Changed',
      message: `The diagram changes these variables' units, so ${whose} rescaled to keep the same quantities:`,
      issues: changed.map((rescale) => ({
        key: rescale.name,
        label: rescale.name,
        message: `${rescale.from} → ${rescale.to}, ${formatFactor(rescale.factor)}`,
      })),
      severity: 'info',
      acceptLabel: 'Rescale and Save',
      rejectLabel: 'Cancel',
    })
    return proceed ? rescales : null
  }

  /**
   * Rescales the values this instance holds for variables whose units a regenerated math changed (confirmUnitRescales):
   * its rows, and values typed for renamed variables, which are in the units their old rows show.
   *
   * @param {Array<Object>} rescales
   * @param {Map<string, string>} renames
   */
  function rescaleInstanceValues(rescales, renames) {
    if (!rescales.length) return
    const renamedTo = new Set(renames.values())
    const pending = pendingValues.value
    const carried = new Map([...pending].filter(([name]) => renamedTo.has(name)))
    pendingValues.value = new Map([...pending, ...rescaleValues(carried, rescales)])
    parameterRows.value = rescaleRows(parameterRows.value, rescales)
  }

  return { isConverting, stageDiagram, applyCelldlValues, renameCelldlRows, confirmUnitRescales, rescaleInstanceValues }
}
