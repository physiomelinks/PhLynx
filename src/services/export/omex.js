import JSZip from 'jszip'
import { COMBINE_FORMATS, OMEX_MANIFEST_NS } from '../../utils/constants'
import { escapeXml } from '../../utils/escape'

/**
 * Where an export writes a library units file, which its modular model imports units from: `units/` and the file's
 * own name, so two files of one name share a place.
 *
 * @param {string} componentFile - The units file's library key.
 * @returns {string}
 */
export function unitsFileLocation(componentFile) {
  return `units/${componentFile.split('/').pop()}`
}

/**
 * Builds the COMBINE archive manifest.xml listing every file included in the
 * archive, plus the mandatory self-referencing "." entry for the archive
 * format itself. See the example archive (enterocyte.omex) for the shape
 * this mirrors.
 */
export function buildManifestXml(entries) {
  const contentLines = entries
    .map(
      (entry) =>
        `  <content location="${escapeXml(entry.location, { apostrophes: false })}" format="${escapeXml(entry.format, { apostrophes: false })}"${entry.master ? ' master="true"' : ''}/>`
    )
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<omexManifest xmlns="${OMEX_MANIFEST_NS}">
  <content location="." format="${COMBINE_FORMATS.omex}"/>
${contentLines}
</omexManifest>
`
}

