import { describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration } from '../src/shared/spotify-resolver'

const appleUrl = 'https://music.apple.com/jp/album/flowers/900?i=123'
const spotifyUrl = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const artistId = '223e4567-e89b-42d3-a456-426614174001'
const albumId = '323e4567-e89b-42d3-a456-426614174003'
const targetId = '123e4567-e89b-42d3-a456-426614174000'

const appleTarget = (overrides: Record<string, unknown> = {}) => ({
  wrapperType: 'track',
  trackId: 123,
  artistId: 456,
  trackName: '花と猫！',
  artistName: '歌手',
  collectionId: 900,
  collectionName: '花と猫！ - Single',
  trackTimeMillis: 200_000,
  ...overrides,
})

const appleSiblings = [
  appleTarget(),
  appleTarget({ trackId: 124, trackName: '二曲目', trackTimeMillis: 190_000 }),
  appleTarget({ trackId: 125, trackName: '三曲目', trackTimeMillis: 210_000 }),
]

const collection = {
  wrapperType: 'collection',
  collectionId: 900,
  artistId: 456,
  collectionName: '花と猫！ - Single',
  trackCount: 3,
  releaseDate: '2020-01-02',
}

const reccoAlbum = (overrides: Record<string, unknown> = {}) => ({
  id: albumId,
  name: '花と猫！ - Single',
  artists: [{ id: artistId, name: '歌手' }],
  totalTracks: 3,
  availableCountries: 'JP,US',
  releaseDateFormat: 'day',
  releaseDate: '2020-01-03',
  upc: '123456789012',
  ...overrides,
})

const reccoTracks = [
  {
    id: targetId,
    trackTitle: '花と猫!',
    artists: [{ id: artistId, name: '歌手' }],
    durationMs: 200_030,
    isrc: 'JPABC2012345',
    href: `${spotifyUrl}?si=private`,
    availableCountries: 'JP,US',
  },
  { id: '223e4567-e89b-42d3-a456-426614174002', trackTitle: '二曲目', durationMs: 190_010 },
  { id: '423e4567-e89b-42d3-a456-426614174004', trackTitle: '三曲目', durationMs: 210_010 },
]

function mockFetch(
  options: {
    jpRows?: unknown[]
    upcRows?: unknown[]
    usRows?: unknown[]
    albums?: unknown[]
    tracks?: unknown[]
    statusFor?: (url: URL) => number | undefined
  } = {},
) {
  const calls: URL[] = []
  const initCalls: RequestInit[] = []
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push(url)
    if (init) initCalls.push(init)
    const status = options.statusFor?.(url)
    if (status) return new Response('', { status })
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.has('upc'))
        return Response.json({ results: options.upcRows ?? [collection, ...appleSiblings] })
      if (url.searchParams.get('country') === 'us') return Response.json({ results: options.usRows ?? [appleTarget()] })
      return Response.json({ results: options.jpRows ?? [collection, ...appleSiblings] })
    }
    if (url.pathname.endsWith('/track/search')) return Response.json({ totalPages: 0, content: [] })
    if (url.pathname.endsWith('/album/search'))
      return Response.json({ totalPages: 1, content: options.albums ?? [reccoAlbum()] })
    if (url.pathname.endsWith(`/album/${albumId}/track`))
      return Response.json({ totalPages: 1, content: options.tracks ?? reccoTracks })
    return new Response('', { status: 404 })
  })
  return { fetcher, calls, initCalls }
}

describe('Spotify album registration resolver', () => {
  it('uses Apple UPC as reverse identity, then confirms one Japan track in the matching Recco album', async () => {
    const { fetcher, calls, initCalls } = mockFetch()
    await expect(
      resolveSpotifyForRegistration(
        { title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl },
        new AbortController().signal,
        fetcher,
      ),
    ).resolves.toBe(spotifyUrl)
    expect(calls.map((url) => `${url.origin}${url.pathname}`)).toEqual([
      'https://itunes.apple.com/lookup',
      'https://itunes.apple.com/lookup',
      'https://api.reccobeats.com/v1/track/search',
      'https://api.reccobeats.com/v1/album/search',
      'https://itunes.apple.com/lookup',
      `https://api.reccobeats.com/v1/album/${albumId}/track`,
    ])
    expect(calls.find((url) => url.pathname.endsWith('/album/search'))?.searchParams.get('searchText')).toBe('花と猫!')
    expect(calls.find((url) => url.searchParams.has('upc'))?.searchParams.get('upc')).toBe('123456789012')
    for (const init of initCalls) {
      expect(init).toMatchObject({
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      })
    }
  })

  it('rejects a UPC that resolves to a different Apple collection before reading Recco tracks', async () => {
    const wrongCollection = { ...collection, collectionId: 901 }
    const upcRows = [wrongCollection, ...appleSiblings.map((row) => ({ ...row, collectionId: 901 }))]
    const { fetcher, calls } = mockFetch({ upcRows })
    await expect(
      resolveSpotifyForRegistration(
        { title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl },
        new AbortController().signal,
        fetcher,
      ),
    ).resolves.toBeNull()
    expect(calls.some((url) => url.pathname.endsWith(`/album/${albumId}/track`))).toBe(false)
  })

  it('requires complete Apple target duration and a unique track-to-recording match', async () => {
    const incomplete = mockFetch({
      upcRows: [collection, appleTarget({ trackTimeMillis: undefined }), ...appleSiblings.slice(1)],
    })
    await expect(
      resolveSpotifyForRegistration(
        { title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl },
        new AbortController().signal,
        incomplete.fetcher,
      ),
    ).resolves.toBeNull()
    const duplicated = mockFetch({
      tracks: [
        reccoTracks[0],
        { ...reccoTracks[0], id: '523e4567-e89b-42d3-a456-426614174005' },
        ...reccoTracks.slice(1),
      ],
    })
    await expect(
      resolveSpotifyForRegistration(
        { title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl },
        new AbortController().signal,
        duplicated.fetcher,
      ),
    ).resolves.toBeNull()
  })

  it('uses a verified localized title and album name when Japanese album names are too short', async () => {
    const shortCollection = { ...collection, collectionName: '猫' }
    const shortAppleRows = [
      appleTarget({ trackName: '猫', collectionName: '猫' }),
      appleTarget({ trackId: 124, trackName: '二曲目', collectionName: '猫', trackTimeMillis: 190_000 }),
      appleTarget({ trackId: 125, trackName: '三曲目', collectionName: '猫', trackTimeMillis: 210_000 }),
    ]
    const usTarget = appleTarget({ trackName: 'Cat', artistName: 'Singer', collectionName: 'The Cats' })
    const localizedTrack = {
      ...reccoTracks[0],
      trackTitle: 'Cat',
      artists: [{ id: artistId, name: 'Singer' }],
    }
    const localizedAlbum = reccoAlbum({ name: 'The Cats', artists: [{ id: artistId, name: 'Singer' }] })
    const { fetcher, calls } = mockFetch({
      jpRows: [shortCollection, ...shortAppleRows],
      usRows: [usTarget],
      upcRows: [shortCollection, ...shortAppleRows],
      albums: [localizedAlbum],
      tracks: [localizedTrack, ...reccoTracks.slice(1)],
    })
    await expect(
      resolveSpotifyForRegistration(
        { title: '猫', artist: '歌手', appleMusicUrl: appleUrl },
        new AbortController().signal,
        fetcher,
      ),
    ).resolves.toBe(spotifyUrl)
    expect(calls.find((url) => url.pathname.endsWith('/album/search'))?.searchParams.get('searchText')).toBe('the cats')
  })

  it('does not query Recco when every trusted album name is too short', async () => {
    const shortCollection = { ...collection, collectionName: '猫犬' }
    const shortAppleRows = [
      appleTarget({ trackName: '猫', collectionName: '猫犬' }),
      appleTarget({ trackId: 124, trackName: '二曲目', collectionName: '猫犬', trackTimeMillis: 190_000 }),
      appleTarget({ trackId: 125, trackName: '三曲目', collectionName: '猫犬', trackTimeMillis: 210_000 }),
    ]
    const { fetcher, calls } = mockFetch({
      jpRows: [shortCollection, ...shortAppleRows],
      usRows: [appleTarget({ trackName: '猫', artistName: '歌手', collectionName: '猫犬' })],
      upcRows: [shortCollection, ...shortAppleRows],
    })
    await expect(
      resolveSpotifyForRegistration(
        { title: '猫', artist: '歌手', appleMusicUrl: appleUrl },
        new AbortController().signal,
        fetcher,
      ),
    ).resolves.toBeNull()
    expect(calls.some((url) => url.hostname === 'api.reccobeats.com')).toBe(false)
  })

  it('rejects non-Japan or unsafe Spotify target tracks and stops on Recco 429', async () => {
    for (const override of [
      { availableCountries: 'US' },
      { href: 'https://open.spotify.com.attacker.test/track/0123456789ABCDEFGHIJKL' },
    ]) {
      const tracks = [{ ...reccoTracks[0], ...override }, ...reccoTracks.slice(1)]
      const { fetcher } = mockFetch({ tracks })
      await expect(
        resolveSpotifyForRegistration(
          { title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl },
          new AbortController().signal,
          fetcher,
        ),
      ).resolves.toBeNull()
    }
    const limited = mockFetch({ statusFor: (url) => (url.hostname === 'api.reccobeats.com' ? 429 : undefined) })
    await expect(
      resolveSpotifyForRegistration(
        { title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl },
        new AbortController().signal,
        limited.fetcher,
      ),
    ).resolves.toBeNull()
    expect(limited.calls.filter((url) => url.hostname === 'api.reccobeats.com')).toHaveLength(1)
  })
})
