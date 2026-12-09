/**
 * Template files in the physiological view: loading one into the user's templates and placing it, saving the view's
 * pieces or one of the user's templates as a file, and the Add Template menu that offers them.
 */

import { ref } from 'vue'

import { notify } from '../utils/notify'
import { isLocalTemplateId } from '../services/bioView/localIds'
import { PIECES_SCHEMA_VERSION } from '../services/bioView/pieces/constants'
import { piecesByModuleName } from '../services/bioView/pieces/pairing'
import { readTemplateFile, summariseProblems, templateFile } from '../services/bioView/templateFiles'
import { downloadJson } from '../utils/save'

/**
 * Template files.
 *
 * @param {Object} options
 * @param {Object} options.templateLibrary - The Bio template library store.
 * @param {Object} options.piecesStore - The view's pieces.
 * @param {import('vue').Ref<Array<Object>>} options.nodes - The diagram's nodes, which name the pieces' modules.
 * @param {(tile: Object, point: {x: number, y: number}) => Promise} options.placeTile - Places a tile as a Build tab
 *   drop would.
 * @returns {{templateFileInput: import('vue').Ref, loadTemplateFile: Function, onTemplateFile: Function,
 *   addFromFile: Function, savePiecesAsTemplate: Function, addTemplateMenu: Function}}
 */
export function useTemplateFiles({ templateLibrary, piecesStore, nodes, placeTile }) {
  const templateFileInput = ref(null)
  /** Where a template loaded from a file goes, in flow coordinates. */
  let templateFileAt = null

  function loadTemplateFile(at) {
    templateFileAt = at
    templateFileInput.value?.click()
  }

  /**
   * Adds the chosen template file to the user's templates and places it as a Build tab drop would, or says what is wrong
   * with it.
   */
  async function onTemplateFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const at = templateFileAt ?? { x: 0, y: 0 }
    const added = await addFromFile(file, (raw) => templateLibrary.addLocalTemplate(raw), 'template')
    if (!added) return
    const { template, warnings } = added
    await placeTile({ kind: 'template', template: template.id }, at)
    if (warnings.length)
      notify.warning({ title: `Loaded ${template.name}`, message: summariseProblems(warnings), html: true })
  }

  /**
   * Reads a file the user chose and adds what it holds, or says what is wrong with it.
   *
   * @param {File} file
   * @param {(raw: *) => Object} add - Adds what the file holds, giving what was added under `key` (null for nothing),
   *   with the errors and warnings.
   * @param {string} key - The field of what add gives that holds what was added.
   * @param {Object} [options] - For readTemplateFile.
   * @returns {Promise<Object|null>} What add gave; null where nothing was added.
   */
  async function addFromFile(file, add, key, options) {
    const { raw, errors: parseErrors } = await readTemplateFile(file, options)
    const added = parseErrors.length ? { [key]: null, errors: parseErrors, warnings: [] } : add(raw)
    if (added[key]) return added
    notify.error({ title: `Could not load ${file.name}`, message: summariseProblems(added.errors), html: true })
    return null
  }

  /** Downloads every piece of the view as a template file anyone can load. */
  function savePiecesAsTemplate() {
    // A template has no store for pictures, so it holds no images; nothing else depends on one.
    // Each piece by the name it goes by now: its module's, where that was renamed.
    const pieces = piecesByModuleName(piecesStore.pieces, nodes.value).filter((piece) => piece.kind !== 'image')
    const template = {
      schemaVersion: PIECES_SCHEMA_VERSION,
      id: 'physiology',
      name: 'Physiology',
      pieces,
    }
    const { filename, text } = templateFile(template)
    downloadJson(filename, text)
    if (pieces.length < piecesStore.pieces.length) {
      notify.info({ title: 'Images left out', message: 'A template can’t hold images, so they were left out of it.' })
    }
  }

  /**
   * The Add Template submenu: built-ins, then the user's own, then loading and removing theirs. A template chosen here is
   * placed as one dropped from the Build tab would be, with its modules.
   */
  function addTemplateMenu(at) {
    const place = (template) => ({
      label: template.name,
      command: () => placeTile({ kind: 'template', template: template.id }, at),
    })
    const builtIn = templateLibrary.library.filter((template) => !isLocalTemplateId(template.id))
    const own = templateLibrary.localTemplates
    return [
      ...builtIn.map(place),
      { separator: true },
      ...own.map(place),
      { label: 'Load Template File…', icon: 'pi pi-upload', command: () => loadTemplateFile(at) },
      ...(own.length
        ? [
            {
              label: 'Save My Template As File…',
              icon: 'pi pi-download',
              items: own.map((template) => ({ label: template.name, command: () => saveTemplate(template) })),
            },
            {
              label: 'Remove from My Templates',
              icon: 'pi pi-trash',
              items: own.map((template) => ({
                label: template.name,
                command: () => templateLibrary.removeLocalTemplate(template.id),
              })),
            },
          ]
        : []),
    ]
  }

  /** Downloads one of the user's templates as a file anyone can load. */
  function saveTemplate(template) {
    const { filename, text } = templateFile(template)
    downloadJson(filename, text)
  }

  return { templateFileInput, loadTemplateFile, onTemplateFile, addFromFile, savePiecesAsTemplate, addTemplateMenu }
}
