import { describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

const appleUrl = 'https://music.apple.com/jp/album/rose/1803063207?i=1803063210'
const input = { title: 'ROSE', artist: 'HANA', appleMusicUrl: appleUrl }
const artistId = '4669ca0f-10f1-4d77-87d2-b6893ccab15f'
const albumId = '43cec679-77d9-45e8-8546-5ddacaaad175'
const trackId = '423e4567-e89b-42d3-a456-426614174003'
const artistHref = 'https://open.spotify.com/artist/7fmXV2O48buswss04YetaN'
const albumHref = 'https://open.spotify.com/album/55t0oiGukh64vuhsACgjtE'
const trackHref = 'https://open.spotify.com/track/ABCDEFGHIJKL0123456789'
const UPC = '4547366741339'

type Bad =
  | 'nonJp'
  | 'conflicting'
  | 'reverse'
  | 'duration'
  | 'discOnly'
  | 'wrongPosition'
  | 'appleDisc'
  | 'appleId'
  | 'duplicate'
  | 'duplicateCase'
  | 'missingIdCompetitor'
  | 'albumIdConflict'
  | 'reccoAlbumConflict'
  | 'pageNumber'
  | 'pages'
  | 'rosterPage'
  | 'failedSearch'
function deferred() {
  let release!: () => void
  let entered!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  return { release, started, wait, enter: entered }
}
function fixture(bad?: Bad, gateAt?: 'albumSearch' | 'upc') {
  const calls: URL[] = []
  const gate = gateAt ? deferred() : null
  const collection = {
    wrapperType: 'collection',
    collectionId: 1803063207,
    artistId: 1792783458,
    artistName: 'HANA',
    collectionName: 'ROSE - Single',
    trackCount: 1,
    releaseDate: '2025-04-02',
    upc: UPC,
  }
  const song = {
    wrapperType: 'track',
    kind: 'song',
    trackId: 1803063210,
    artistId: 1792783458,
    artistName: 'HANA',
    collectionId: 1803063207,
    collectionName: 'ROSE - Single',
    trackName: 'ROSE',
    trackTimeMillis: 164783,
    trackNumber: 1,
    discNumber: 1,
    releaseDate: '2025-04-02',
  }
  const artist = { id: artistId, name: 'HANA', href: artistHref }
  const album = {
    id: albumId,
    name: 'ROSE',
    href: albumHref,
    albumType: 'single',
    artists: [artist],
    totalTracks: 1,
    availableCountries: bad === 'nonJp' ? 'US' : 'JP',
    releaseDateFormat: 'day',
    releaseDate: '2025-04-02',
    upc: UPC,
  }
  const roster = {
    id: trackId,
    trackTitle: 'ROSE',
    artists: [artist],
    href: trackHref,
    isrc: 'JPABC2012345',
    durationMs: bad === 'duration' ? 164786 : 164782,
    ...(bad === 'discOnly' ? { discNumber: 1 } : bad === 'wrongPosition' ? { discNumber: 2, trackNumber: 1 } : {}),
    availableCountries: 'JP',
    reccoAlbumId: bad === 'reccoAlbumConflict' ? '723e4567-e89b-42d3-a456-426614174009' : albumId,
    ...(bad === 'albumIdConflict' ? { albumId: '723e4567-e89b-42d3-a456-426614174009' } : {}),
  }
  const filler = Array.from({ length: 24 }, (_, i) => ({
    id: `523e4567-e89b-42d3-a456-${String(i + 1).padStart(12, '0')}`,
    name: `Other ${i}`,
    albumType: 'album',
    totalTracks: 10,
    releaseDateFormat: 'day',
    releaseDate: '2020-01-01',
    availableCountries: 'JP',
    artists: [artist],
  }))
  const albums: Record<string, unknown>[] = [album, ...filler]
  if (bad === 'conflicting') albums[1] = { ...album, id: '623e4567-e89b-42d3-a456-426614174006' }
  if (bad === 'duplicate') albums[1] = { ...album }
  if (bad === 'duplicateCase') albums[1] = { ...album, id: albumId.toUpperCase() }
  if (bad === 'missingIdCompetitor') albums[1] = { ...album, id: undefined, href: undefined, upc: undefined }
  // Same title from another artist and a previous HANA release should not make the target ambiguous.
  if (!bad) {
    albums[1] = {
      ...album,
      id: '623e4567-e89b-42d3-a456-426614174006',
      name: 'Rose',
      releaseDate: '2014-06-17',
      artists: [
        {
          ...artist,
          id: '723e4567-e89b-42d3-a456-426614174007',
          name: 'The Front Bottoms',
          href: 'https://open.spotify.com/artist/2234567890123456789012',
        },
      ],
    }
    albums[2] = { ...album, id: '623e4567-e89b-42d3-a456-426614174008', name: 'Rose', releaseDate: '2020-04-01' }
  }
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (gateAt === 'upc' && url.searchParams.has('upc') && gate) {
        gate.enter()
        await gate.wait
      }
      if (url.searchParams.has('upc') && bad !== 'appleId') {
        const otherCollection = {
          ...collection,
          collectionId: 1900000001,
          collectionName: 'Later Album',
          trackCount: 3,
          releaseDate: '2025-05-01',
          upc: undefined,
        }
        const otherTracks = [1, 2, 3].map((number) => ({
          ...song,
          trackId: 1900000001 + number,
          collectionId: 1900000001,
          collectionName: 'Later Album',
          trackName: `Other ${number}`,
          trackTimeMillis: 180000,
          trackCount: 3,
          discNumber: 1,
          trackNumber: number,
          releaseDate: '2025-05-01',
        }))
        return Response.json({
          results: [
            collection,
            bad === 'appleDisc' ? { ...song, discNumber: 2 } : song,
            otherCollection,
            ...otherTracks,
          ],
        })
      }
      if (bad === 'appleId' && url.searchParams.has('upc'))
        return Response.json({
          results: [
            { ...collection, collectionId: 1803063208 },
            { ...song, collectionId: 1803063208 },
          ],
        })
      return Response.json({ results: [collection, song] })
    }
    if (url.pathname.endsWith('/track/search')) {
      if (bad === 'failedSearch') return new Response(null, { status: 503 })
      return Response.json({ totalPages: 0, content: [] })
    }
    if (url.pathname.endsWith('/album/search')) {
      if (gateAt === 'albumSearch' && gate) {
        gate.enter()
        await gate.wait
      }
      if (bad === 'pages')
        return Response.json({ totalPages: 2, totalElements: 700, size: 25, page: 1, content: albums })
      return Response.json({
        totalPages: 28,
        totalElements: 700,
        size: 25,
        page: 0,
        ...(bad === 'pageNumber' ? { number: 1 } : {}),
        content: albums,
      })
    }
    if (url.pathname === `/v1/album/${albumId}/track`)
      return Response.json({ totalPages: bad === 'rosterPage' ? 2 : 1, totalElements: 1, size: 50, content: [roster] })
    if (url.pathname === `/v1/track/${trackId}/album`)
      return Response.json({
        totalPages: 1,
        totalElements: 1,
        content: [bad === 'reverse' ? { ...album, id: '723e4567-e89b-42d3-a456-426614174009' } : album],
      })
    return new Response(null, { status: 404 })
  }
  return { calls, fetcher, gate }
}
function blueJeansFetcher(fetcher: typeof fetch): typeof fetch {
  return async (request, init) => {
    const response = await fetcher(request, init)
    const url = new URL(String(request))
    if (!response.ok) return response
    const data = (await response.json()) as Record<string, unknown>
    if (url.hostname === 'itunes.apple.com' && Array.isArray(data.results)) {
      const results = data.results as unknown[]
      const updated = results.map((raw: unknown) => {
        if (!raw || typeof raw !== 'object') return raw
        const row = raw as Record<string, unknown>
        if (row.collectionId === 1803063207)
          return {
            ...row,
            collectionName: 'Blue Jeans - Single',
            trackName: 'Blue Jeans',
            trackCensoredName: 'Blue Jeans',
            trackTimeMillis: row.wrapperType === 'track' ? 206707 : row.trackTimeMillis,
            releaseDate: '2025-07-14T07:00:00Z',
            upc: '4547366759990',
          }
        return row
      })
      data.results = url.searchParams.has('upc')
        ? updated.filter(
            (raw: unknown) =>
              raw && typeof raw === 'object' && (raw as Record<string, unknown>).collectionId === 1803063207,
          )
        : updated
    }
    if (url.pathname.endsWith('/album/search') && Array.isArray(data.content)) {
      const target = data.content[0] as Record<string, unknown>
      data.content[0] = { ...target, name: 'Blue Jeans', releaseDate: '2025-07-14', upc: '4547366759990' }
    }
    if (url.pathname.endsWith('/album/43cec679-77d9-45e8-8546-5ddacaaad175/track') && Array.isArray(data.content)) {
      const target = data.content[0] as Record<string, unknown>
      data.content[0] = { ...target, trackTitle: 'Blue Jeans', durationMs: 206706 }
    }
    if (url.pathname.endsWith('/track/423e4567-e89b-42d3-a456-426614174003/album') && Array.isArray(data.content)) {
      const target = data.content[0] as Record<string, unknown>
      data.content[0] = { ...target, name: 'Blue Jeans', releaseDate: '2025-07-14', upc: '4547366759990' }
    }
    return Response.json(data)
  }
}

describe('paged single registration', () => {
  it("proves a unique paged JP single in seven requests, allowing the Apple duration's 1ms difference", async () => {
    const f = fixture()
    const result = await resolveSpotifyForRegistration(input, undefined, f.fetcher)
    expect(result).toBe(trackHref)
    expect(f.calls).toHaveLength(7)
    expect(f.calls.filter((url) => url.pathname.endsWith('/album/search'))).toHaveLength(1)
  })
  it('starts the same proof for the observed Blue Jeans first-page shape', async () => {
    const f = fixture()
    const url = await resolveSpotifyForRegistration(
      { ...input, title: 'Blue Jeans' },
      undefined,
      blueJeansFetcher(f.fetcher),
    )
    expect(url).toBe(trackHref)
    expect(f.calls).toHaveLength(7)
    expect(f.calls[6]?.pathname).toBe(`/v1/track/${trackId}/album`)
  })
  it.each([
    'nonJp',
    'conflicting',
    'reverse',
    'duration',
    'discOnly',
    'wrongPosition',
    'appleDisc',
    'appleId',
    'duplicate',
    'duplicateCase',
    'missingIdCompetitor',
    'albumIdConflict',
    'reccoAlbumConflict',
    'pageNumber',
    'pages',
    'rosterPage',
  ] as const)('rejects %s evidence', async (bad) => {
    const f = fixture(bad)
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
  })
  it('does not try album lookup after a failed track search', async () => {
    const f = fixture('failedSearch')
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
    expect(f.calls.some((url) => url.pathname.endsWith('/album/search'))).toBe(false)
  })
  it('does not add paged-single traffic to click lookups', async () => {
    const f = fixture()
    await expect(resolveSpotifyTrack(input, undefined, f.fetcher)).resolves.toBeNull()
    expect(f.calls.some((url) => url.pathname.endsWith('/album/search'))).toBe(false)
  })
  it('notifies at the boundary before paged proof communication', async () => {
    const f = fixture()
    const onBackgroundProof = vi.fn()
    await expect(
      resolveSpotifyForRegistration(input, undefined, f.fetcher, undefined, { onBackgroundProof }),
    ).resolves.toBe(trackHref)
    expect(onBackgroundProof).toHaveBeenCalledTimes(1)
    expect(f.calls).toHaveLength(7)
  })
})
