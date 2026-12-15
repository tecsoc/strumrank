import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

const artistId = '223e4567-e89b-42d3-a456-426614174001'
const albumId = '323e4567-e89b-42d3-a456-426614174002'
const trackId = '423e4567-e89b-42d3-a456-426614174003'
const artist = { id: artistId, name: 'MARETU', href: 'https://open.spotify.com/artist/1234567890123456789012' }
const href = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const input = {
  title: 'あいしていたのに',
  artist: 'MARETU',
  appleMusicUrl: 'https://music.apple.com/jp/album/aishiteitanoni/800?i=123',
}
type Bad =
  | 'noJapan'
  | 'artist'
  | 'date'
  | 'ambiguousAlbum'
  | 'apple'
  | 'trackId'
  | 'isrc'
  | 'url'
  | 'duration'
  | 'country'
  | 'pages'
  | 'candidate'

function fixture(bad?: Bad) {
  const calls: URL[] = []
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: 'MARETU',
    collectionName: 'Aishiteitanoni - Single',
    trackCount: 1,
    releaseDate: '2023-08-02',
  }
  const song = {
    wrapperType: 'track',
    kind: 'song',
    trackId: 123,
    artistId: 42,
    artistName: 'MARETU',
    collectionId: 800,
    collectionName: 'あいしていたのに - Single',
    trackName: input.title,
    trackTimeMillis: 200000,
    trackNumber: 1,
    discNumber: 1,
    releaseDate: '2023-08-02',
  }
  const candidate = {
    id: trackId,
    href,
    trackTitle: 'Aishiteitanoni',
    artists: [artist],
    durationMs: 200120,
    isrc: 'JPABC2012345',
    availableCountries: 'JP',
  }
  const album = {
    id: albumId,
    name: 'Aishiteitanoni - Single',
    artists: [artist],
    totalTracks: 1,
    releaseDateFormat: 'day',
    releaseDate: bad === 'date' ? '2023-08-03' : '2023-08-02',
    upc: '3617221666037',
  }
  const japan = {
    ...album,
    id: '323e4567-e89b-42d3-a456-426614174004',
    releaseDate: '2022-08-02',
    availableCountries: bad === 'noJapan' ? 'US' : 'JP',
    artists: bad === 'artist' ? [{ ...artist, href: 'https://example.com/artist' }] : [artist],
  }
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us')
        return Response.json({
          results: [{ ...song, trackName: 'Aishiteitanoni', collectionName: 'Aishiteitanoni - Single' }],
        })
      return Response.json({
        results: [collection, url.searchParams.has('upc') && bad === 'apple' ? { ...song, trackId: 999 } : song],
      })
    }
    if (url.pathname === '/v1/track/search') {
      if (url.searchParams.get('searchText') !== 'Aishiteitanoni') return Response.json({ totalPages: 0, content: [] })
      return Response.json({
        totalPages: bad === 'pages' ? 2 : 1,
        content:
          bad === 'candidate' ? [candidate, { ...candidate, id: '423e4567-e89b-42d3-a456-426614174005' }] : [candidate],
      })
    }
    if (url.pathname === `/v1/track/${trackId}/album`)
      return Response.json({
        totalPages: 1,
        content:
          bad === 'ambiguousAlbum'
            ? [album, japan, { ...album, id: '323e4567-e89b-42d3-a456-426614174006' }]
            : [album, japan],
      })
    if (url.pathname === `/v1/album/${albumId}/track`)
      return Response.json({
        totalPages: 1,
        content: [
          {
            ...candidate,
            reccoAlbumId: albumId,
            id: bad === 'trackId' ? albumId : trackId,
            isrc: bad === 'isrc' ? 'JPABC2012346' : candidate.isrc,
            href: bad === 'url' ? 'https://open.spotify.com/track/1123456789ABCDEFGHIJKL' : href,
            durationMs: bad === 'duration' ? 200121 : candidate.durationMs,
            availableCountries: bad === 'country' ? 'US' : 'JP',
          },
        ],
      })
    return new Response(null, { status: 404 })
  }
  return { calls, fetcher }
}

describe('single timing reissue', () => {
  it('confirms the same-day single and its Japanese availability using the same track ID', async () => {
    const f = fixture()
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBe(href)
    expect(f.calls).toHaveLength(7)
    expect(f.calls.filter((url) => url.searchParams.has('upc'))).toHaveLength(1)
    await expect(resolveSpotifyTrack(input, undefined, f.fetcher)).resolves.toBeNull()
  })
  it.each([
    'noJapan',
    'artist',
    'date',
    'ambiguousAlbum',
    'apple',
    'trackId',
    'isrc',
    'url',
    'duration',
    'country',
    'pages',
    'candidate',
  ] as const)('rejects %s mismatch', async (bad) => {
    const f = fixture(bad)
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
    expect(f.calls.length).toBeLessThanOrEqual(7)
  })
})

type Conflict =
  | 'pages'
  | 'isrc'
  | 'artistId'
  | 'artistHref'
  | 'duplicateId'
  | 'duplicateUrl'
  | 'duration'
  | 'twoExact'
  | 'albumCountry'
  | 'albumDate'
  | 'albumCount'
  | 'albumArtist'
  | 'apple'
  | 'roster'

function exactFixture(conflict?: Conflict) {
  const calls: URL[] = []
  const track = {
    id: trackId,
    href,
    trackTitle: '雨のうた',
    artists: [artist],
    durationMs: 200000,
    isrc: 'JPABC2012345',
    availableCountries: 'JP',
  }
  const variants = [
    track,
    {
      ...track,
      id: conflict === 'duplicateId' ? trackId : '423e4567-e89b-42d3-a456-426614174005',
      href: conflict === 'duplicateUrl' ? href : 'https://open.spotify.com/track/1123456789ABCDEFGHIJKL',
      artists: [
        conflict === 'artistId'
          ? { ...artist, id: '223e4567-e89b-42d3-a456-426614174007' }
          : conflict === 'artistHref'
            ? { ...artist, href: 'https://open.spotify.com/artist/2234567890123456789012' }
            : artist,
      ],
      durationMs: conflict === 'twoExact' ? 200001 : 199995,
      isrc: conflict === 'isrc' ? 'JPABC2012346' : track.isrc,
    },
    {
      ...track,
      id: '423e4567-e89b-42d3-a456-426614174008',
      href: 'https://open.spotify.com/track/2123456789ABCDEFGHIJKL',
      durationMs: conflict === 'duration' ? 199749 : 199946,
    },
  ]
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: 'MARETU',
    collectionName: '雨のうた - Single',
    trackCount: 1,
    releaseDate: '2023-08-02',
  }
  const song = {
    wrapperType: 'track',
    kind: 'song',
    trackId: 123,
    artistId: 42,
    artistName: 'MARETU',
    collectionId: 800,
    collectionName: '雨のうた - Single',
    trackName: '雨のうた',
    trackTimeMillis: 200000,
    trackNumber: 1,
    discNumber: 1,
    releaseDate: '2023-08-02',
  }
  const album = {
    id: albumId,
    name: '雨のうた',
    artists:
      conflict === 'albumArtist'
        ? [{ ...artist, href: 'https://open.spotify.com/artist/2234567890123456789012' }]
        : [artist],
    totalTracks: conflict === 'albumCount' ? 2 : 1,
    releaseDateFormat: 'day',
    releaseDate: conflict === 'albumDate' ? '2023-08-03' : '2023-08-02',
    availableCountries: conflict === 'albumCountry' ? 'US' : 'JP',
    upc: '3617221666037',
  }
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us') return Response.json({ results: [song] })
      return Response.json({
        results: [collection, url.searchParams.has('upc') && conflict === 'apple' ? { ...song, trackId: 999 } : song],
      })
    }
    if (url.pathname === '/v1/track/search')
      return Response.json({ totalPages: conflict === 'pages' ? 2 : 1, content: variants })
    if (url.pathname === `/v1/track/${trackId}/album`) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname === `/v1/album/${albumId}/track`)
      return Response.json({
        totalPages: 1,
        content: [{ ...track, reccoAlbumId: albumId, isrc: conflict === 'roster' ? 'JPABC2012346' : track.isrc }],
      })
    return new Response(null, { status: 404 })
  }
  return { calls, fetcher, input: { ...input, title: '雨のうた' } }
}

describe('same recording with nearby single durations', () => {
  it.each([resolveSpotifyForRegistration, resolveSpotifyTrack])(
    'verifies the unique exact track through its Japanese single',
    async (resolve) => {
      const f = exactFixture()
      await expect(resolve(f.input, undefined, f.fetcher)).resolves.toBe(href)
      expect(f.calls.length).toBeLessThanOrEqual(7)
      expect(f.calls.filter((url) => url.searchParams.has('upc'))).toHaveLength(1)
    },
  )
  it.each([
    'pages',
    'isrc',
    'artistId',
    'artistHref',
    'duplicateId',
    'duplicateUrl',
    'duration',
    'twoExact',
    'albumCountry',
    'albumDate',
    'albumCount',
    'albumArtist',
    'apple',
    'roster',
  ] as const)('rejects %s conflicts', async (conflict) => {
    const f = exactFixture(conflict)
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
    expect(f.calls.length).toBeLessThanOrEqual(7)
  })
})
