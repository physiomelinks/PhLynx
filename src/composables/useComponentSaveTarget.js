/**
 * Where an instance editor's save writes the math, and the naming rules on the way: Save As for a new component, the
 * names a new component can't take, whether to overwrite stored math, and the name a diagram's module is saved under.
 */

import { computed } from 'vue'

import { usePromptState } from './usePromptState'
import { getModelComponentNamesInBackground } from '../services/libcellml/modelQueries'
import { diagramSaveRef, findInGrouping, isSameName, newComponentGrouping } from '../services/userModules'
import { renameLayoutComponent, renameModelComponent } from '../utils/cellmlDom'
import { PROTECTED_MATH_REFS, USER_MODULES_FILE } from '../utils/constants'
import { cleanName, sanitiseName } from '../utils/identifiers'
import { notify } from '../utils/notify'
import { plural } from '../utils/text'

/**
 * The save's target and naming rules.
 *
 * @param {Object} options
 * @param {Object} options.store - The library store.
 * @param {Object} options.module - The module as edited: `mathRef`, `componentName` and `componentFile` (refs of the
 *   instance's math), `format` (ref of the module's format, from services/moduleFormats), `isDiagramRenamable` (ref:
 *   whether the component name field names a diagram's module) and `typedName` (ref of the component name typed).
 * @param {Object} options.instance - `name` (ref of the instance name typed), `applyToAll` (ref of "Apply math changes
 *   to all"), `siblings` (ref of the other instances' ids on the math) and `otherNodesOn(mathRef)`, the ids of the
 *   other instances on a math.
 * @param {Function} options.choose - The confirm dialog's choose.
 * @returns {{saveAs: import('vue').Ref<Object>, resolveSaveAs: Function, newComponentFile: Function,
 *   isComponentNameTaken: Function, promptComponentSaveAs: Function, handleMathOverwrite: Function,
 *   renamedDiagramComponent: Function, diagramPreviewRef: import('vue').ComputedRef<string>,
 *   overwritableDiagram: Function, resolveMathTarget: Function}} `saveAs` and `resolveSaveAs` drive the
 *   ComponentSaveAsDialog.
 */
export function useComponentSaveTarget({ store, module, instance, choose }) {
  const {
    mathRef: instanceMathRef,
    componentName,
    componentFile,
    format: moduleFormat,
    isDiagramRenamable,
    typedName: editableComponentName,
  } = module
  const { name: editableName, applyToAll, siblings, otherNodesOn } = instance

  const {
    state: saveAs,
    ask: askSaveAs,
    resolve: resolveSaveAs,
  } = usePromptState({ message: '', initialName: '', file: USER_MODULES_FILE, isTaken: isComponentNameTaken })

  /**
   * Checks whether a component name is a template's (PROTECTED_MATH_REFS), in any grouping.
   *
   * @param {string} name
   * @returns {boolean}
   */
  const isTemplateName = (name) => [...PROTECTED_MATH_REFS].some((ref) => isSameName(ref.split(':')[1], name))

  /**
   * Gets the grouping a component saved under a new name goes in. Only a module new from the template is a user module:
   * a diagram's goes in User_Modules.celldl, CellML's in User_Modules.cellml. An edit of existing math, renamed or saved
   * as new, stays in that math's grouping.
   *
   * @param {boolean} [isDiagram] - Whether it's a diagram's, as the module's format says by default.
   * @returns {string}
   */
  const newComponentFile = (isDiagram = moduleFormat.value.id === 'celldl') =>
    newComponentGrouping(instanceMathRef.value, { isDiagram })

  /**
   * Explains why a name can't be a new component's, or returns '' when it can: a template's, the edited component's, or
   * one its grouping already has are all refused, ignoring case. Names only need to differ within a grouping.
   *
   * @param {string} name
   * @param {{file?: string}} [options] - The grouping it goes in, as Save As last asked by default.
   * @returns {string}
   */
  function isComponentNameTaken(name, { file = saveAs.value.file } = {}) {
    if (isTemplateName(name)) return `"${name}" is a template and can't be overwritten.`
    if (isSameName(name, componentName.value ?? '') || findInGrouping(store.availableMath.keys(), file, name)) {
      return `A component named "${name}" already exists.`
    }
    return ''
  }

  /**
   * Like isComponentNameTaken, but also refuses the component the other instances use.
   *
   * @param {string} name
   * @returns {string}
   */
  function isSharedComponentNameTaken(name, { file = saveAs.value.file } = {}) {
    if (`${file}:${name}` === instanceMathRef.value) return `"${name}" is used by the other instances.`
    return isComponentNameTaken(name, { file })
  }

  /**
   * Asks for a new component name before saving math that can't keep its current one.
   *
   * @param {string} message - Why a new name is needed.
   * @param {{file?: string, initialName?: string, isTaken?: (name: string) => string}} [options] - The grouping the
   *   component goes in (newComponentFile by default), the name offered, the instance's by default, and why a name can't
   *   be used, or '' when it can (isComponentNameTaken by default).
   * @returns {Promise<string|null>} The new name, or null if cancelled.
   */
  function promptComponentSaveAs(
    message,
    { file = newComponentFile(), initialName = editableName.value, isTaken = isComponentNameTaken } = {},
  ) {
    return askSaveAs({ message, initialName: sanitiseName(initialName ?? ''), file, isTaken })
  }

  /**
   * Asks whether to overwrite stored math, or save it as a new component under an unused name. With "Apply math changes
   * to all" unticked, math other instances use is never overwritten: it asks for the new component's name straight away.
   *
   * @param {string} name - The stored component's name, offered to edit.
   * @param {{file?: string, mathRef?: string}} [options] - The grouping a new component goes in (newComponentFile by
   *   default), and the math overwritten, the instance's by default, whose other instances the warning counts, with the
   *   siblings that switch to it when ticked.
   * @returns {Promise<{name: string|null}|null>} The new component's name, a null name to overwrite, or null to cancel.
   */
  async function handleMathOverwrite(name, { file = newComponentFile(), mathRef = instanceMathRef.value } = {}) {
    const sharedWith = otherNodesOn(mathRef)
    if (!applyToAll.value && sharedWith.length > 0) {
      const count = sharedWith.length
      const renamed = await promptComponentSaveAs(
        `${plural(count, 'other instance')} use${count !== 1 ? '' : 's'} ${name}. ` +
          'Name a new component for this instance’s math, or tick “Apply math changes to all” to change them all.',
        { file, isTaken: isSharedComponentNameTaken },
      )
      return renamed ? { name: renamed } : null
    }
    // Siblings switching to other existing math change too.
    const switching = mathRef !== instanceMathRef.value && applyToAll.value ? siblings.value : []
    const count = new Set([...sharedWith, ...switching]).size
    const affects = count > 0 ? ` This will affect ${plural(count, 'other instance')}.` : ''
    const choice = await choose({
      header: 'Overwrite Math?',
      message: `"${name}" already exists.${affects} Overwrite it, or save your changes as a new component?`,
      severity: 'warning',
      acceptLabel: 'Overwrite',
      extraLabel: 'Save as new component',
      rejectLabel: 'Cancel',
    })
    if (choice === 'accept') return { name: null }
    if (choice !== 'extra') return null
    const renamed = await promptComponentSaveAs('Save your changes as a new component under an unused name.', {
      file,
      initialName: name,
    })
    return renamed ? { name: renamed } : null
  }

  /**
   * Gets the component name typed for a diagram's module, when it differs from the module's (isDiagramRenamable).
   *
   * @returns {string|null}
   */
  function renamedDiagramComponent() {
    if (!isDiagramRenamable.value) return null
    const name = cleanName(editableComponentName.value)
    return name && name !== componentName.value ? name : null
  }

  /**
   * The math the diagram's save converts for, which its live conversion names units against: the template's in the
   * CellDL user modules grouping, a renamed module's under its new name in its own grouping.
   */
  const diagramPreviewRef = computed(() => diagramSaveRef(instanceMathRef.value, renamedDiagramComponent()))

  /**
   * Gets the diagram's module a renamed diagram may overwrite: one under that name in the diagram's grouping, where a
   * renamed diagram is saved, never a template's or CellML's.
   *
   * @param {string} name
   * @returns {string|null} Its math reference, or null when there's none to overwrite.
   */
  function overwritableDiagram(name) {
    const mathRef = `${componentFile.value}:${name}`
    if (isTemplateName(name) || isSameName(name, componentName.value ?? '') || PROTECTED_MATH_REFS.has(mathRef))
      return null
    if (!store.availableMath.has(mathRef)) return null
    return store.getMathSource(mathRef)?.format === 'celldl' ? mathRef : null
  }

  // What saving the template's math as a new component does, and what may have been meant instead.
  const NEW_MODULE_NOTICE =
    'Saving adds a new module to the library. If this is meant to be another instance of a module you already have, ' +
    'cancel and drop that module instead, then give that instance its own parameter set.'

  /**
   * Works out the math reference a save writes to, asking before overwriting stored math or renaming a save of the
   * template. Math saved under its component's name overwrites it in place; a new component, renamed or saved as new,
   * stays in its math's grouping, or, from the template, goes in the CellML user modules grouping (newComponentFile).
   * A diagram's module there is never overwritten.
   *
   * @param {string} math - The math to save.
   * @param {Object|null} layout - Its text layout.
   * @returns {Promise<{mathRef: string, math: string, layout: Object|null}|null>} Null when the save stops.
   */
  async function resolveMathTarget(math, layout) {
    const componentNames = await getModelComponentNamesInBackground(math)
    if (!componentNames || componentNames.length === 0) {
      notify.error({ message: 'Could not find a valid component name in the model.' })
      return null
    }
    const newComponentName = componentNames[0].trim()
    const file = newComponentFile(false)
    const renamedTo = (name) => ({
      mathRef: `${file}:${name}`,
      math: renameModelComponent(math, newComponentName, name),
      layout: renameLayoutComponent(layout, newComponentName, name),
    })

    // The template, or math renamed to a template's name, is saved as a new component, as a diagram is.
    const isRenamed = newComponentName !== componentName.value
    const ownRef = `${componentFile.value}:${newComponentName}`
    if (PROTECTED_MATH_REFS.has(ownRef) || (isRenamed && isTemplateName(newComponentName))) {
      const why = PROTECTED_MATH_REFS.has(ownRef)
        ? 'is the template new instances start from'
        : "is a template and can't be overwritten"
      const renamed = await promptComponentSaveAs(
        `"${newComponentName}" ${why}. Save your changes as a new component instead. ${NEW_MODULE_NOTICE}`,
        { file },
      )
      return renamed ? renamedTo(renamed) : null
    }
    const mathRef = isRenamed ? `${file}:${newComponentName}` : ownRef
    // A renamed component's grouping may have its name in another case, or a diagram's module under it, neither of which
    // it can overwrite.
    const sameName = isRenamed && findInGrouping(store.availableMath.keys(), file, newComponentName)
    const isDiagramModule = !!sameName && (store.getMathSource(sameName)?.format ?? 'cellml') !== 'cellml'
    if (sameName && (sameName !== mathRef || isDiagramModule)) {
      const renamed = await promptComponentSaveAs(
        `A component named "${newComponentName}" already exists. Save your changes as a new component under another name.`,
        { file, initialName: newComponentName },
      )
      return renamed ? renamedTo(renamed) : null
    }
    if (store.availableMath.has(mathRef)) {
      const choice = await handleMathOverwrite(newComponentName, { file, mathRef })
      if (!choice) return null
      if (choice.name) return renamedTo(choice.name)
    }
    return { mathRef, math, layout }
  }

  return {
    saveAs,
    resolveSaveAs,
    newComponentFile,
    isComponentNameTaken,
    promptComponentSaveAs,
    handleMathOverwrite,
    renamedDiagramComponent,
    diagramPreviewRef,
    overwritableDiagram,
    resolveMathTarget,
  }
}
