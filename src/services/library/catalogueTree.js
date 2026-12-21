import { moduleRefOf } from '../../utils/namespaces'

/** The key of a catalogue category's group, which LibraryArea keys and opens groups by. */
export const catalogueGroupKey = (category) => `catalogue:${category}`

/**
 * The catalogue's modules as LibraryArea lists them: a group per category, a card per module type in it, and the
 * type's versions as the card's modules. A version shows once it is in the library; until then its card lists it
 * under `versions` only.
 *
 * @param {Object[]} modules - Catalogue modules, in catalogue order.
 * @param {(moduleRef: string) => Object|undefined} getModule - The library's module under a ref.
 * @returns {Array<{ componentFile: string, label: string, namespace: null, catalogue: Object[], cards: Object[] }>}
 *   Groups by category; each card has `cardKey`, `componentName`, `label`, `modules` (the versions loaded, each with
 *   `moduleSubtype` and `versionLabel`) and `versions` (the catalogue modules).
 */
export function catalogueGroups(modules, getModule) {
  const categories = new Map()
  for (const module of modules) {
    let types = categories.get(module.category)
    if (!types) categories.set(module.category, (types = new Map()))
    if (!types.has(module.module_type)) types.set(module.module_type, [])
    types.get(module.module_type).push(module)
  }

  return [...categories]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([category, types]) => ({
      componentFile: catalogueGroupKey(category),
      label: category.split('/').join(' / '),
      namespace: null,
      catalogue: [...types.values()].flat(),
      cards: [...types]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([type, versions]) => ({
          cardKey: `${catalogueGroupKey(category)}::${type}`,
          componentName: type,
          label: type,
          versions,
          modules: versions.flatMap((version) => {
            const module = getModule(moduleRefOf(type, version.version))
            return module ? [{ ...module, moduleSubtype: version.version, versionLabel: version.title || null }] : []
          }),
        })),
    }))
}

/**
 * The library's other groups, without the modules the catalogue's cards show, or any other module on their math (the
 * plain module each component of a fetched CellML file gets).
 *
 * @param {Object[]} groups - libraryStore.libraryGroups.
 * @param {Map<string, Object>|Set<string>} claimed - The catalogue's module refs.
 * @returns {Object[]}
 */
export function unclaimedGroups(groups, claimed) {
  if (!claimed.size) return groups
  const claimedMath = new Set()
  for (const group of groups) {
    for (const card of group.cards) {
      for (const module of card.modules) if (claimed.has(module.moduleRef)) claimedMath.add(module.mathRef)
    }
  }
  const shown = (module) => !claimed.has(module.moduleRef) && !claimedMath.has(module.mathRef)
  return groups
    .map((group) => ({
      ...group,
      cards: group.cards.map((card) => ({ ...card, modules: card.modules.filter(shown) })).filter((card) => card.modules.length),
    }))
    .filter((group) => group.cards.length)
}
