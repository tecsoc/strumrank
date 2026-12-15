import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const editionRoute = vi.hoisted(() =>
  vi.fn(async (_recording: unknown, candidates: { url: string }[]) => candidates[0]?.url ?? null),
)
const originalRoute = vi.hoisted(() =>
  vi.fn(async (_recording: unknown, candidates: { url: string }[]) => candidates[0]?.url ?? null),
)
vi.mock('../src/shared/spotify-album-resolver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/spotify-album-resolver')>()
  return { ...actual, findEditionTrack: editionRoute, findOriginalRelease: originalRoute }
})

import { resolveSpotifyForRegistration } from '../src/shared/spotify-resolver'

const albumId = '323e4567-e89b-42d3-a456-426614174003'
const artistId = '223e4567-e89b-42d3-a456-426614174001'
const appleUrl = 'https://music.apple.com/jp/album/example/900?i=123'
const spotifyUrl = 'https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAAA'
const isrc = 'JPABC2012345'

function fixture(
  options: {
    title?: string
    artist?: string
    count?: number
    compilation?: boolean
    search?: unknown[]
    filteredSearch?: unknown[]
    firstPages?: number
    album?: unknown[]
    albumPages?: number
  } = {},
) {
  const title = options.title ?? 'Answer'
  const artist = options.artist ?? 'Singer'
  const count = options.count ?? 3
  const collection = {
    wrapperType: 'collection',
    collectionId: 900,
    artistId: options.compilation ? 999 : 456,
    artistName: options.compilation ? 'Various Artists' : artist,
    collectionName: 'Album',
    trackCount: count,
    releaseDate: '2020-01-02',
  }
  const songs = Array.from({ length: count }, (_, index) => ({
    wrapperType: 'track',
    kind: 'song',
    trackId: 123 + index,
    artistId: 456,
    artistName: artist,
    trackName: index === 0 ? title : `Side ${index + 1}`,
    collectionId: 900,
    collectionName: 'Album',
    trackTimeMillis: 200000 + index * 1000,
    trackNumber: index + 1,
    discNumber: 1,
  }))
  const search = options.search ?? [
    {
      id: '123e4567-e89b-42d3-a456-426614174000',
      trackTitle: title,
      artists: [{ id: artistId, name: artist }],
      durationMs: 200000,
      isrc,
      href: spotifyUrl,
      availableCountries: 'JP',
    },
  ]
  const calls: URL[] = []
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us')
        return Response.json({ results: [{ ...songs[0], artistName: artist }] })
      return Response.json({ results: [collection, ...songs] })
    }
    if (url.pathname.endsWith('/track/search'))
      return Response.json({
        totalPages: url.searchParams.has('artist') ? 1 : (options.firstPages ?? 1),
        content: url.searchParams.has('artist') ? (options.filteredSearch ?? search) : search,
      })
    if (/\/track\/[0-9a-f-]+\/album$/.test(url.pathname))
      return Response.json({ totalPages: options.albumPages ?? 1, content: options.album ?? [] })
    if (url.pathname.endsWith('/album/search')) return Response.json({ totalPages: 1, content: [] })
    return new Response(null, { status: 404 })
  }
  return { fetcher, calls, input: { title, artist, appleMusicUrl: appleUrl } }
}

function candidate(id: number, changes: Record<string, unknown> = {}) {
  return {
    id: `123e4567-e89b-42d3-a456-${String(id).padStart(12, '0')}`,
    trackTitle: 'Answer',
    artists: [{ id: artistId, name: 'Singer' }],
    durationMs: 200000,
    isrc,
    href: spotifyUrl,
    availableCountries: 'JP',
    ...changes,
  }
}

beforeEach(() => {
  editionRoute.mockClear()
  originalRoute.mockClear()
})
afterEach(() => vi.restoreAllMocks())

describe('registration release routing', () => {
  it('routes the two exact compilation duplicates with different ISRCs to edition verification', async () => {
    const results = [
      candidate(10),
      candidate(11, { isrc: 'USABC2012345', href: 'https://open.spotify.com/track/BBBBBBBBBBBBBBBBBBBBBB' }),
    ]
    const { fetcher, input } = fixture({ count: 5, compilation: true, search: results })
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(spotifyUrl)
    expect(editionRoute).toHaveBeenCalledOnce()
    expect(editionRoute.mock.calls[0]?.[1]).toHaveLength(2)
  })

  it('requeries a paged Japanese single by verified Apple artist and requires the same complete-page candidate', async () => {
    const result = [candidate(10, { trackTitle: '忘れてください', artists: [{ id: artistId, name: 'ヨルシカ' }] })]
    const album = {
      id: albumId,
      name: 'Album',
      artists: [{ id: artistId, name: 'ヨルシカ' }],
      totalTracks: 1,
      availableCountries: 'JP',
      releaseDateFormat: 'day',
      releaseDate: '2020-01-02',
    }
    const { fetcher, calls, input } = fixture({
      title: '忘れてください',
      artist: 'ヨルシカ',
      count: 1,
      firstPages: 7,
      search: result,
      album: [album],
    })
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(spotifyUrl)
    const searches = calls.filter((url) => url.pathname.endsWith('/track/search'))
    expect(searches).toHaveLength(2)
    expect(searches[1]?.searchParams.get('artist')).toBe('ヨルシカ')
    expect(editionRoute).not.toHaveBeenCalled()
  })
  it.each([
    [
      'additional track candidate',
      {
        filteredSearch: [
          candidate(10, { trackTitle: '忘れてください', artists: [{ id: artistId, name: 'ヨルシカ' }] }),
          candidate(11, {
            trackTitle: '忘れてください',
            artists: [{ id: artistId, name: 'ヨルシカ' }],
            href: 'https://open.spotify.com/track/BBBBBBBBBBBBBBBBBBBBBB',
          }),
        ],
      },
    ],
    ['incomplete album page', { albumPages: 2 }],
    [
      'multiple matching albums',
      {
        album: [
          {
            id: albumId,
            name: 'Album',
            artists: [{ id: artistId, name: 'ヨルシカ' }],
            totalTracks: 1,
            availableCountries: 'JP',
            releaseDateFormat: 'day',
            releaseDate: '2020-01-02',
          },
          {
            id: '423e4567-e89b-42d3-a456-426614174004',
            name: 'Album',
            artists: [{ id: artistId, name: 'ヨルシカ' }],
            totalTracks: 1,
            availableCountries: 'JP',
            releaseDateFormat: 'day',
            releaseDate: '2020-01-02',
          },
        ],
      },
    ],
  ])('rejects the Japanese single fallback with %s', async (_label, overrides) => {
    const row = candidate(10, { trackTitle: '忘れてください', artists: [{ id: artistId, name: 'ヨルシカ' }] })
    const validAlbum = {
      id: albumId,
      name: 'Album',
      artists: [{ id: artistId, name: 'ヨルシカ' }],
      totalTracks: 1,
      availableCountries: 'JP',
      releaseDateFormat: 'day',
      releaseDate: '2020-01-02',
    }
    const { fetcher, input } = fixture({
      title: '忘れてください',
      artist: 'ヨルシカ',
      count: 1,
      firstPages: 7,
      search: [row],
      album: [validAlbum],
      ...overrides,
    })
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBeNull()
  })

  it('routes 3+ same-recording candidates to original UPC release matching', async () => {
    const results = [
      candidate(10),
      candidate(11, { trackTitle: 'ANSWER', href: 'https://open.spotify.com/track/BBBBBBBBBBBBBBBBBBBBBB' }),
      candidate(12, { trackTitle: 'answer', href: 'https://open.spotify.com/track/CCCCCCCCCCCCCCCCCCCCCC' }),
    ]
    const { fetcher, input } = fixture({ search: results })
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(spotifyUrl)
    expect(originalRoute).toHaveBeenCalledOnce()
    expect(originalRoute.mock.calls[0]?.[1]).toHaveLength(3)
  })

  it('uses original release matching for one normal candidate with no valid album row', async () => {
    const { fetcher, input } = fixture({ search: [candidate(10)] })
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(spotifyUrl)
    expect(originalRoute).toHaveBeenCalledOnce()
    expect(originalRoute.mock.calls[0]?.[1]).toHaveLength(1)
  })
})
