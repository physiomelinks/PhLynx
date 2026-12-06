import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const resources = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../resources')

/**
 * Reads a file from `tests/resources` as text.
 *
 * @param {...string} segments The file's path within `tests/resources`.
 * @returns {string}
 */
export const readResource = (...segments) => readFileSync(path.join(resources, ...segments), 'utf8')

/**
 * Reads a file from `tests/resources/parameters` as text.
 *
 * @param {string} name The file's name.
 * @returns {string}
 */
export const readParameterResource = (name) => readResource('parameters', name)
