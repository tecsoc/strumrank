import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing fixture data')
  return value
}

const artistId = '223e4567-e89b-42d3-a456-426614174001'
const albumId = '323e4567-e89b-42d3-a456-426614174002'
const trackId = '423e4567-e89b-42d3-a456-426614174003'
const artistHref = 'https://open.spotify.com/artist/1234567890123456789012'
const trackHref = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const input = { title: 'I', artist: '歌手', appleMusicUrl: 'https://music.apple.com/jp/album/i/800?i=123' }
type Bad =
  | 'alias'
  | 'appleDate'
  | 'artistHref'
  | 'ambiguousArtist'
  | 'pages'
  | 'albumDate'
  | 'albumCountry'
  | 'trackCountry'
  | 'duration'
  | 'isrc'
  | 'url'
  | 'reverse'
  | 'trackCount'
  | 'albumTotal'
  | 'albumDuplicate'
  | 'reverseDuplicate'
  | 'reverseTotal'
  | 'appleUpc'
function fixture(bad?: Bad) {
  const calls: URL[] = []
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: '歌手',
    collectionName: 'I',
    trackCount: 1,
    releaseDate: '2023-09-06',
    upc: bad === 'appleUpc' ? '0788044896246' : '4988044896246',
  }
  const song = {
    wrapperType: 'track',
    kind: 'song',
    trackId: 123,
    artistId: 42,
    artistName: '歌手',
    collectionId: 800,
    collectionName: 'I',
    trackName: 'I',
    trackTimeMillis: 200000,
    trackNumber: 1,
    discNumber: 1,
    releaseDate: bad === 'appleDate' ? '2023-09-07' : '2023-09-06',
  }
  const artist = {
    id: artistId,
    name: 'Creep Hyp',
    href: bad === 'artistHref' ? 'https://example.com/artist/1' : artistHref,
  }
  const album = {
    id: albumId,
    name: 'I',
    artists: [artist],
    totalTracks: bad === 'trackCount' ? 2 : 1,
    availableCountries: bad === 'albumCountry' ? 'US' : 'JP',
    releaseDateFormat: 'day',
    releaseDate: bad === 'albumDate' ? '2023-09-07' : '2023-09-06',
    upc: '4988044896246',
  }
  const track = {
    id: trackId,
    trackTitle: 'I',
    artists: [artist],
    href: bad === 'url' ? 'https://example.com/track/1' : trackHref,
    isrc: bad === 'isrc' ? 'INVALID' : 'JPABC2012345',
    durationMs: bad === 'duration' ? 200002 : 200001,
    availableCountries: bad === 'trackCountry' ? 'US' : 'JP',
    reccoAlbumId: albumId,
  }
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us')
        return Response.json({ results: [{ ...song, artistName: bad === 'alias' ? 'Creephyp' : 'CreepHyp' }] })
      return Response.json({ results: [collection, song] })
    }
    if (url.pathname === '/v1/artist/search') {
      const content = bad === 'ambiguousArtist' ? [artist, { ...artist, id: trackId }] : [artist]
      return Response.json({ totalPages: 1, totalElements: content.length, content })
    }
    if (url.pathname === `/v1/artist/${artistId}/album`) {
      const content = [
        album,
        ...Array.from({ length: 49 }, (_, i) => ({
          ...album,
          id: `723e4567-e89b-42d3-a456-${String(i + 1).padStart(12, '0')}`,
          name: `Other ${i}`,
        })),
      ]
      if (bad === 'albumDuplicate') content.push({ ...album, id: trackId, availableCountries: 'US' })
      return Response.json({
        totalPages: bad === 'pages' ? 2 : 1,
        totalElements: bad === 'albumTotal' ? content.length - 1 : content.length,
        content,
      })
    }
    if (url.pathname === `/v1/album/${albumId}/track`)
      return Response.json({ totalPages: 1, totalElements: 1, content: [track] })
    if (url.pathname === `/v1/track/${trackId}/album`) {
      const content = [
        { ...album, id: bad === 'reverse' ? trackId : albumId },
        ...(bad === 'reverseDuplicate'
          ? [{ ...album, id: '723e4567-e89b-42d3-a456-426614174009', availableCountries: 'US' }]
          : []),
      ]
      return Response.json({
        totalPages: 1,
        totalElements: bad === 'reverseTotal' ? content.length + 1 : content.length,
        content,
      })
    }
    return new Response(null, { status: 404 })
  }
  return { fetcher, calls }
}
describe('short single registration', () => {
  it.each([
    ['I - Single', true],
    ['I - EP', false],
    ['I - Single (Live)', false],
    ['Other - Single', false],
  ] as const)('checks the single suffix on %s', async (name, accepted) => {
    const f = fixture()
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      const url = new URL(String(request))
      const data = (await response.json()) as {
        results?: Record<string, unknown>[]
        content?: Record<string, unknown>[]
      }
      if (url.hostname === 'itunes.apple.com')
        return Response.json({
          ...data,
          results: required(data.results).map((row) => ({ ...row, collectionName: name })),
        })
      if (url.pathname === `/v1/artist/${artistId}/album` || url.pathname === `/v1/track/${trackId}/album`)
        return Response.json({
          ...data,
          content: required(data.content).map((row) => (row.id === albumId ? { ...row, name: 'I' } : row)),
        })
      return Response.json(data)
    }
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(accepted ? trackHref : null)
  })
  it('finds a one-character single by the verified English artist spelling', async () => {
    const f = fixture()
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBe(trackHref)
    expect(f.calls.filter((url) => url.hostname === 'api.reccobeats.com').map((url) => url.pathname)).toEqual([
      '/v1/artist/search',
      `/v1/artist/${artistId}/album`,
      `/v1/album/${albumId}/track`,
      `/v1/track/${trackId}/album`,
    ])
    expect(f.calls.find((url) => url.pathname === '/v1/artist/search')?.searchParams.get('searchText')).toBe(
      'Creep Hyp',
    )
    await expect(
      resolveSpotifyTrack(input, undefined, async (request, init) => f.fetcher(request, init)),
    ).resolves.toBeNull()
  })
  it.each([
    'alias',
    'appleDate',
    'artistHref',
    'ambiguousArtist',
    'pages',
    'albumDate',
    'albumCountry',
    'trackCountry',
    'duration',
    'isrc',
    'url',
    'reverse',
    'trackCount',
    'albumTotal',
    'albumDuplicate',
    'reverseDuplicate',
    'reverseTotal',
    'appleUpc',
  ] as const)('rejects %s mismatch', async (bad) => {
    const f = fixture(bad)
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
  })
})
