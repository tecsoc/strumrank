const APPLE_BYTES = 2 * 1024 * 1024
const RECCO_BYTES = 512 * 1024

function invalidResponse() {
  return new Error('invalid catalog response')
}

function limits(url: URL) {
  if (url.hostname === 'itunes.apple.com') return { bytes: APPLE_BYTES, rows: 201, field: 'results' }
  if (url.hostname === 'api.reccobeats.com') {
    const size = url.searchParams.get('size')
    if (size !== null && (!/^\d+$/.test(size) || Number(size) < 1 || Number(size) > 50)) throw invalidResponse()
    return { bytes: RECCO_BYTES, rows: size === null ? 50 : Number(size), field: 'content' }
  }
  throw invalidResponse()
}

export async function readCatalogResponse(response: Response, url: URL, signal: AbortSignal): Promise<unknown> {
  const limit = limits(url)
  const body = response.body
  if (!body) throw invalidResponse()
  const reader = body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    if (signal.aborted) {
      cancel()
      throw new Error('aborted')
    }
    const length = response.headers.get('content-length')
    if (length !== null && /^\d+$/.test(length) && Number(length) > limit.bytes) {
      cancel()
      throw invalidResponse()
    }
    let buffer = new Uint8Array(4096)
    let used = 0
    while (true) {
      const { done, value } = await reader.read()
      if (signal.aborted) throw new Error('aborted')
      if (done) break
      if (value.byteLength > limit.bytes - used) {
        cancel()
        throw invalidResponse()
      }
      if (used + value.byteLength > buffer.length) {
        const grown = new Uint8Array(Math.min(limit.bytes, Math.max(buffer.length * 2, used + value.byteLength)))
        grown.set(buffer)
        buffer = grown
      }
      buffer.set(value, used)
      used += value.byteLength
    }
    let data: unknown
    try {
      data = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(buffer.subarray(0, used)))
    } catch {
      throw invalidResponse()
    }
    if (typeof data !== 'object' || data === null || Array.isArray(data)) throw invalidResponse()
    const rows = (data as Record<string, unknown>)[limit.field]
    if (!Array.isArray(rows) || rows.length > limit.rows) throw invalidResponse()
    if (limit.field === 'content') {
      const { totalElements, totalPages } = data as Record<string, unknown>
      if (totalElements !== undefined) {
        if (
          typeof totalElements !== 'number' ||
          !Number.isSafeInteger(totalElements) ||
          totalElements < 0 ||
          (totalPages !== undefined &&
            (typeof totalPages !== 'number' || !Number.isSafeInteger(totalPages) || totalPages < 0)) ||
          (typeof totalPages === 'number' && totalPages > 1
            ? totalElements < rows.length
            : totalElements !== rows.length) ||
          (totalPages === 0 && rows.length !== 0)
        )
          throw invalidResponse()
      }
    }
    return data
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
