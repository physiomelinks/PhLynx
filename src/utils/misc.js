
/**
 * Reads a file with a FileReader, rejecting when it can't be read rather than waiting for ever.
 *
 * @param {Blob} file
 * @param {'readAsText'|'readAsArrayBuffer'} method
 * @returns {Promise<string|ArrayBuffer>}
 */
const readFile = (file, method) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => resolve(e.target.result)
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`))
    reader[method](file)
  })

/**
 * Read a File object as text.
 *
 * @param {Blob} file
 * @returns {Promise<string>}
 */
export const readFileAsText = (file) => readFile(file, 'readAsText')

/**
 * Read a File object as bytes.
 *
 * @param {Blob} file
 * @returns {Promise<ArrayBuffer>}
 */
export const readFileAsArrayBuffer = (file) => readFile(file, 'readAsArrayBuffer')

/**
 * Takes the chosen file from a file input's `change` event and clears the input, so picking the
 * same file again still fires `change`.
 */
export function takeInputFile(event) {
  const target = event?.target
  const file = target?.files?.[0]
  if (target && 'value' in target) target.value = ''
  return file
}

/**
 * Hash a string to a 53-bit integer using the cyrb53 algorithm.
 * @param str Input string to hash.
 * @param seed Integer seed for the hash function (default: 0).
 * @returns A 53-bit integer hash of the input string.
 */
export const cyrb53 = (str, seed = 0) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for(let i = 0, ch; i < str.length; i++) {
        ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1  = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2  = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);

    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};

/**
 * Limits a number to a range.
 *
 * @param {number} value
 * @param {number} low
 * @param {number} high
 * @returns {number} `low` below it, `high` above it, else `value`.
 */
export const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

/**
 * Whether two values write the same JSON: plain data alike, though key order counts.
 *
 * @param {*} value
 * @param {*} otherValue
 * @returns {boolean}
 */
export const isSame = (value, otherValue) => JSON.stringify(value) === JSON.stringify(otherValue)

/**
 * Finds the item with a name, or, when no name is given, the only item.
 *
 * @param {Array<{name: string}>} items
 * @param {string} [name]
 * @returns {Object|false|undefined} The item; falsy when there is none, or no name and not exactly one item.
 */
export const namedOrOnly = (items, name) => (name ? items.find((item) => item.name === name) : items.length === 1 && items[0])
