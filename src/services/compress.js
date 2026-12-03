
// Helper: Converts a Blob to a pure Base64 string (strips the "data:..." prefix)
const blobToBase64 = (blob) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      // reader.result is like "data:application/zip;base64,UEsDB..."
      // We only want the part after the comma
      const base64data = reader.result.split(',')[1]
      resolve(base64data)
    }
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

export const base64ToBlob = async (base64data, mimeType = 'application/zip') => {
  const dataUrl = `data:${mimeType};base64,${base64data}`
  const res = await fetch(dataUrl)
  return await res.blob()
}

async function gzipBlob(blob) {
  const stream = blob.stream().pipeThrough(new CompressionStream('gzip'))
  return await new Response(stream).blob()
}

async function gunzipBlob(blob) {
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'))
  return await new Response(stream).blob()
}

export const base64ToUtf8 = async (base64data) => {
  const compressedBlob = await base64ToBlob(base64data, 'application/gzip')
  const blob = await gunzipBlob(compressedBlob)
  return await blob.text()
}

/** Longest URL every common browser opens: Firefox refuses longer ones as "an invalid or illegal string". */
export const OPENCOR_URL_LIMIT = 1024 * 1024

/**
 * Builds the Web OpenCOR link that opens an archive passed as a data URL.
 *
 * @param {string} dataUri - The archive as a base64 data URL.
 * @returns {string|null} The link, or null when it's longer than OPENCOR_URL_LIMIT.
 */
export function buildOpenCorUrl(dataUri) {
  const url = `https://opencor.ws/app/?opencor://openFile/#${dataUri}`
  return url.length <= OPENCOR_URL_LIMIT ? url : null
}

export async function createOmexDataFragment(omexBlob) {
  return createDataFragment(omexBlob, 'application/zip')
}

export async function createDataFragment(zipBlob, mimeType) {
  const base64String = await blobToBase64(zipBlob)

  return `data:${mimeType};base64,${base64String}`
}
