/**
 * Disjoint sets of keys, such as variables that couplings make equivalent. A key joins as it is first named.
 *
 * @returns {{
 *   find: (key: *) => *,
 *   union: (a: *, b: *) => void,
 *   keys: () => IterableIterator<*>,
 * }} `find` gives the key that stands for a key's set; `union` merges two keys' sets, the second's root standing for
 *   both; `keys` lists every key named so far, in the order first named.
 */
export function unionFind() {
  const parent = new Map()
  const find = (key) => {
    if (!parent.has(key)) parent.set(key, key)
    let root = key
    while (parent.get(root) !== root) root = parent.get(root)
    parent.set(key, root)
    return root
  }
  const union = (a, b) => {
    parent.set(find(a), find(b))
  }
  return { find, union, keys: () => parent.keys() }
}
