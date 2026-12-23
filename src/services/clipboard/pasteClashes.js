/**
 * What a paste brings that clashes with the library it lands in: copied math, side-cars, configs or global constants
 * that differ from those this workspace keeps under the same name. Refs name math and configs by file and component,
 * not by content, so an edit made in another workspace keeps its ref.
 */

import { withoutOwner } from '../configOwnership'
import { renameSidecar } from '../annotations/sidecarEdit'
import { parseModuleRef } from '../../utils/config'
import { renameLayoutComponent, renameModelComponent } from '../../utils/cellmlDom'
import { GLOBAL_CONSTANT_TYPE } from '../../utils/constants'
import { isSame } from '../../utils/misc'
import { mathRefOf, moduleRefOf, splitMathRef } from '../../utils/namespaces'

/**
 * The global constants copied nodes read: each global row's name, with the constant as the library holds it.
 *
 * @param {Object[]} nodes - The copied nodes.
 * @param {(name: string) => Object|undefined} getGlobalConstant
 * @returns {Object<string, {value: string, units: string, data_reference: string|null}>}
 */
export function globalsOf(nodes, getGlobalConstant) {
  const globals = {}
  for (const node of nodes) {
    for (const row of node.data?.variables ?? []) {
      const constant = row.type === GLOBAL_CONSTANT_TYPE && getGlobalConstant(row.name)
      if (constant) globals[row.name] = { ...constant }
    }
  }
  return globals
}

/**
 * The library units a copy needs: those its maths and global constants name, and those they are built from, each
 * with its definition as the library holds it. CellML's built-in units, and units a math defines itself, are left out.
 *
 * @param {string[]} maths - The copied maths.
 * @param {Object[]} globals - The copied global constants.
 * @param {Map<string, Array<Object>>} definitions - The library's units definitions (libraryStore.unitDefinitions).
 * @returns {Object<string, Array<{units: string, prefix: number, exponent: number, multiplier: number}>>}
 */
export function unitsOf(maths, globals, definitions) {
  const named = [
    ...maths.flatMap((math) => [...(math ?? '').matchAll(/\bunits="([^"]+)"/g)].map((match) => match[1])),
    ...globals.map((constant) => constant.units),
  ]
  const units = {}
  const visit = (name) => {
    if (!name || name in units || !definitions.has(name)) return
    units[name] = definitions.get(name)
    units[name].forEach((part) => visit(part.units))
  }
  named.forEach(visit)
  return units
}

/**
 * The snapshot's entries with one per math, the first that names it.
 *
 * @param {Object} storeSnapshot - The clipboard's, by `moduleRef::mathRef`.
 * @returns {Object[]}
 */
const mathEntries = (storeSnapshot) => [
  ...new Map(Object.values(storeSnapshot ?? {}).map((entry) => [entry.mathRef, entry])).values(),
]

/**
 * A config as clashes compare it: without the instance that owns it, which a paste never brings.
 *
 * @param {Object} module
 * @returns {Object}
 */
const comparable = (module) => withoutOwner(module)

/**
 * Finds what a paste would change in the library: math or side-cars it holds under the copied refs with different
 * content, configs that differ, and global constants with another value or units.
 *
 * @param {Object} clipboard - The pasted clipboard: storeSnapshot and globals.
 * @param {Object} libraryStore
 * @returns {Array<{kind: 'math'|'module'|'global', ref: string, label: string}>} Empty when the paste only adds.
 */
export function findPasteClashes({ storeSnapshot, globals }, libraryStore) {
  const clashes = []
  for (const entry of mathEntries(storeSnapshot)) {
    const math = libraryStore.availableMath.get(entry.mathRef)
    if (math === undefined) continue
    const parts = [
      math !== entry.math && 'maths',
      (libraryStore.getModuleAnnotations(entry.mathRef) ?? null) !== (entry.annotations ?? null) && 'annotations',
      !isSame(libraryStore.getMathSource(entry.mathRef) ?? null, entry.source ?? null) && 'source',
    ].filter(Boolean)
    if (parts.length) {
      const component = splitMathRef(entry.mathRef)?.component ?? entry.mathRef
      clashes.push({ kind: 'math', ref: entry.mathRef, label: `${component}: ${parts.join(', ')} differ` })
    }
  }
  const seen = new Set()
  for (const entry of Object.values(storeSnapshot ?? {})) {
    if (seen.has(entry.moduleRef)) continue
    seen.add(entry.moduleRef)
    const existing = libraryStore.availableModules.get(entry.moduleRef)
    if (existing && !isSame(comparable(existing), comparable(entry.module))) {
      clashes.push({ kind: 'module', ref: entry.moduleRef, label: `Config ${entry.moduleRef} differs` })
    }
  }
  for (const [name, constant] of Object.entries(globals ?? {})) {
    const existing = libraryStore.getGlobalConstant(name)
    if (existing && (existing.value !== constant.value || existing.units !== constant.units)) {
      const value = (c) => `${c.value} ${c.units ?? ''}`.trim()
      clashes.push({ kind: 'global', ref: name, label: `Global ${name}: ${value(existing)} here, ${value(constant)} pasted` })
    }
  }
  return clashes
}

/**
 * The first name `<base>_2`, `<base>_3`, … that is free.
 *
 * @param {string} base
 * @param {(name: string) => boolean} isTaken
 * @returns {string}
 */
function freeName(base, isTaken) {
  let name
  for (let i = 2; isTaken((name = `${base}_${i}`)); i++);
  return name
}

/**
 * Moves the clashing math and configs of a clipboard to new names, so a paste keeps both its own and this workspace's.
 * A clashing math gets a new component name in its file, carried through its layout and side-car; a config that
 * clashes, or whose math moved while this workspace has it, gets a new subtype. The pasted nodes follow.
 *
 * @param {Object} clipboard - nodes and storeSnapshot.
 * @param {Array<Object>} clashes - From findPasteClashes.
 * @param {Object} libraryStore
 * @returns {Promise<Object>} A copy of the clipboard on the new names.
 */
export async function keepBoth(clipboard, clashes, libraryStore) {
  const mathRefs = new Map()
  const takenMath = (ref) => libraryStore.availableMath.has(ref) || [...mathRefs.values()].includes(ref)
  for (const { ref } of clashes.filter((clash) => clash.kind === 'math')) {
    const { file, component } = splitMathRef(ref)
    const name = freeName(component, (candidate) => takenMath(mathRefOf(file, candidate)))
    mathRefs.set(ref, mathRefOf(file, name))
  }

  const clashingModules = new Set(clashes.filter((clash) => clash.kind === 'module').map((clash) => clash.ref))
  const moduleRefs = new Map()
  const takenModule = (ref) => libraryStore.availableModules.has(ref) || [...moduleRefs.values()].includes(ref)
  for (const entry of Object.values(clipboard.storeSnapshot ?? {})) {
    const isMoved = mathRefs.has(entry.module?.mathRef) && libraryStore.availableModules.has(entry.moduleRef)
    if (moduleRefs.has(entry.moduleRef) || !(clashingModules.has(entry.moduleRef) || isMoved)) continue
    const { moduleType, moduleSubtype, namespace } = parseModuleRef(entry.moduleRef)
    const subtype = freeName(moduleSubtype, (candidate) => takenModule(moduleRefOf(moduleType, candidate, namespace)))
    moduleRefs.set(entry.moduleRef, moduleRefOf(moduleType, subtype, namespace))
  }

  const storeSnapshot = {}
  for (const entry of Object.values(clipboard.storeSnapshot ?? {})) {
    const mathRef = mathRefs.get(entry.mathRef) ?? entry.mathRef
    const moduleRef = moduleRefs.get(entry.moduleRef) ?? entry.moduleRef
    const renamed = { ...entry, mathRef, moduleRef, module: { ...entry.module, moduleRef, mathRef } }
    if (mathRef !== entry.mathRef) {
      const from = splitMathRef(entry.mathRef).component
      const to = splitMathRef(mathRef).component
      renamed.math = renameModelComponent(entry.math, from, to)
      renamed.layout = renameLayoutComponent(entry.layout ?? null, from, to)
      if (typeof entry.annotations === 'string') {
        renamed.annotations = await renameSidecar(entry.annotations, entry.mathRef, mathRef)
      }
    }
    storeSnapshot[`${moduleRef}::${mathRef}`] = renamed
  }

  const nodes = clipboard.nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      mathRef: mathRefs.get(node.data?.mathRef) ?? node.data?.mathRef,
      moduleRef: moduleRefs.get(node.data?.moduleRef) ?? node.data?.moduleRef,
    },
  }))
  return { ...clipboard, nodes, storeSnapshot }
}

/**
 * The clipboard's entries for the clashes Replace here writes: each clashing math's entry, and each clashing config.
 *
 * @param {Object} storeSnapshot
 * @param {Array<Object>} clashes - From findPasteClashes.
 * @returns {{maths: Object[], modules: Object[]}}
 */
export function replacedEntries(storeSnapshot, clashes) {
  const refs = (kind) => new Set(clashes.filter((clash) => clash.kind === kind).map((clash) => clash.ref))
  const mathRefs = refs('math')
  const moduleRefs = refs('module')
  const entries = Object.values(storeSnapshot ?? {})
  return {
    maths: mathEntries(storeSnapshot).filter((entry) => mathRefs.has(entry.mathRef)),
    modules: [...new Map(entries.filter((entry) => moduleRefs.has(entry.moduleRef)).map((e) => [e.moduleRef, e.module])).values()],
  }
}
