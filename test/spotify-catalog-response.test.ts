import { describe, expect, it, vi } from 'vitest'
import { readCatalogResponse } from '../src/shared/spotify-catalog-response'

const apple = new URL('https://itunes.apple.com/lookup')
const recco = new URL('https://api.reccobeats.com/v1/album/example/track?size=25')
const signal = () => new AbortController().signal
const encode = (value: string) => new TextEncoder().encode(value)

function streamResponse(chunks: Uint8Array[], cancel = vi.fn()) {
  let index = 0
  return {
    cancel,
    response: new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (index === chunks.length) controller.close()
          else controller.enqueue(chunks[index++])
        },
        cancel,
      }),
    ),
  }
}

describe('catalog response limits', () => {
  it('accepts Apple 200 tracks and a collection and handles split UTF-8', async () => {
    const data = { results: Array.from({ length: 201 }, () => ({ title: '曲' })) }
    const bytes = encode(JSON.stringify(data))
    const { response } = streamResponse([bytes.slice(0, 13), bytes.slice(13)])
    expect(await readCatalogResponse(response, apple, signal())).toEqual(data)
  })

  it('rejects excess rows for both providers and respects Recco size', async () => {
    for (const [url, field, count] of [
      [apple, 'results', 202],
      [recco, 'content', 26],
      [new URL('https://api.reccobeats.com/v1/artist/example/album'), 'content', 51],
    ] as const) {
      await expect(
        readCatalogResponse(Response.json({ [field]: Array(count).fill({}) }), url, signal()),
      ).rejects.toThrow('invalid catalog response')
    }
  })

  it('cancels streams exceeding actual limits without a length header', async () => {
    for (const [url, bytes] of [
      [apple, 2 * 1024 * 1024],
      [recco, 512 * 1024],
    ] as const) {
      const { response, cancel } = streamResponse([new Uint8Array(bytes + 1), encode('unused')])
      await expect(readCatalogResponse(response, url, signal())).rejects.toThrow('invalid catalog response')
      expect(cancel).toHaveBeenCalledOnce()
    }
  })

  it('rejects declared oversized responses before reading', async () => {
    const { response, cancel } = streamResponse([encode('{}')])
    response.headers.set('content-length', String(2 * 1024 * 1024 + 1))
    await expect(readCatalogResponse(response, apple, signal())).rejects.toThrow('invalid catalog response')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('cancels a pending read on abort', async () => {
    const cancel = vi.fn()
    const controller = new AbortController()
    const response = new Response(new ReadableStream<Uint8Array>({ cancel }))
    const pending = readCatalogResponse(response, apple, controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow('aborted')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('validates Recco totals before caching', async () => {
    const content = [{ id: 'example' }]
    for (const data of [
      { content, totalPages: 0, totalElements: 1 },
      { content, totalPages: 1, totalElements: 2 },
      { content, totalPages: 2, totalElements: 0 },
      { content, totalPages: 2, totalElements: -1 },
      { content, totalPages: 2, totalElements: 1.5 },
      { content, totalPages: 2, totalElements: '1' },
      { content, totalPages: -1, totalElements: 1 },
    ]) {
      await expect(readCatalogResponse(Response.json(data), recco, signal())).rejects.toThrow(
        'invalid catalog response',
      )
    }
  })
})
