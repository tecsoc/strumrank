import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

const primary = {
  id: '223e4567-e89b-42d3-a456-426614174001',
  name: 'Example Singer',
  href: 'https://open.spotify.com/artist/1234567890123456789012',
}
const guest = {
  id: '223e4567-e89b-42d3-a456-426614174002',
  name: 'Kenshi Yonezu',
  href: 'https://open.spotify.com/artist/1snhtMLeb2DYoMOcVbb8iB',
}
const albumId = '323e4567-e89b-42d3-a456-426614174003'
const targetId = '423e4567-e89b-42d3-a456-426614174004'
const targetUrl = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const input = {
  title: '星を探して',
  artist: 'Example Singer×米津玄師',
  appleMusicUrl: 'https://music.apple.com/jp/album/catalog/800?i=123',
}
type Conflict = 'guest' | 'solo' | 'twoExact' | 'country' | 'sideTrack' | 'upc' | 'pages'

function fixture(conflict?: Conflict) {
  const calls: URL[] = []
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: primary.name,
    collectionName: 'Hoshi o Sagashite - Single',
    trackCount: 3,
    releaseDate: '2023-08-02',
  }
  const base = {
    wrapperType: 'track',
    kind: 'song',
    artistId: 42,
    artistName: primary.name,
    collectionId: 800,
    collectionName: '星を探して - Single',
    discNumber: 1,
    releaseDate: collection.releaseDate,
  }
  const target = {
    ...base,
    trackId: 123,
    artistName: input.artist,
    trackName: input.title,
    trackTimeMillis: 200000,
    trackNumber: 2,
  }
  const sides = [
    { ...base, trackId: 124, trackName: '朝の光', trackTimeMillis: 180000, trackNumber: 1 },
    { ...base, trackId: 125, trackName: '夜の海', trackTimeMillis: 190000, trackNumber: 3 },
  ]
  const track = {
    id: targetId,
    href: targetUrl,
    trackTitle: input.title,
    artists: [primary, guest],
    durationMs: 199999,
    isrc: 'JPABC2012345',
    availableCountries: 'JP',
  }
  const alternative = {
    ...track,
    id: '423e4567-e89b-42d3-a456-426614174005',
    href: 'https://open.spotify.com/track/1123456789ABCDEFGHIJKL',
    durationMs: conflict === 'twoExact' ? 200001 : 200242,
  }
  const searchTrack = {
    ...track,
    artists:
      conflict === 'guest'
        ? [primary, { ...guest, href: 'https://open.spotify.com/artist/2234567890123456789012' }]
        : conflict === 'solo'
          ? [primary]
          : track.artists,
    availableCountries: conflict === 'country' ? 'US' : 'JP',
  }
  const album = {
    id: albumId,
    name: collection.collectionName,
    artists: [primary],
    totalTracks: 3,
    availableCountries: 'JP',
    releaseDateFormat: 'day',
    releaseDate: collection.releaseDate,
    upc: '3617221666037',
  }
  const roster = [
    {
      ...track,
      id: '423e4567-e89b-42d3-a456-426614174006',
      href: 'https://open.spotify.com/track/2123456789ABCDEFGHIJKL',
      trackTitle: conflict === 'sideTrack' ? '夜の海' : '朝の光',
      artists: [primary],
      durationMs: 180020,
      isrc: 'JPABC2012346',
      reccoAlbumId: albumId,
    },
    { ...track, reccoAlbumId: albumId },
    {
      ...track,
      id: '423e4567-e89b-42d3-a456-426614174007',
      href: 'https://open.spotify.com/track/3123456789ABCDEFGHIJKL',
      trackTitle: '夜の海',
      artists: [primary],
      durationMs: 190000,
      isrc: 'JPABC2012347',
      reccoAlbumId: albumId,
    },
  ]
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us') return Response.json({ results: [target] })
      return Response.json({
        results: [
          url.searchParams.has('upc') && conflict === 'upc' ? { ...collection, collectionId: 999 } : collection,
          target,
          ...sides,
        ],
      })
    }
    if (url.pathname === '/v1/track/search') {
      if (url.searchParams.get('artist') !== primary.name) return new Response(null, { status: 400 })
      return Response.json({
        totalPages: conflict === 'pages' ? 2 : 1,
        content: [
          alternative,
          searchTrack,
          {
            ...track,
            id: '423e4567-e89b-42d3-a456-426614174008',
            trackTitle: '星を探して (SOLO ver.)',
            artists: [primary],
          },
        ],
      })
    }
    if (url.pathname === `/v1/track/${targetId}/album`) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname === `/v1/album/${albumId}/track`)
      return Response.json({ totalPages: 1, content: [roster[2], roster[1], roster[0]] })
    return new Response(null, { status: 404 })
  }
  return { calls, fetcher }
}

describe('Japanese duet release verification', () => {
  it.each([resolveSpotifyForRegistration, resolveSpotifyTrack])(
    'confirms the single exact candidate on the full album',
    async (resolve) => {
      const f = fixture()
      await expect(resolve(input, undefined, f.fetcher)).resolves.toBe(targetUrl)
      expect(f.calls.length).toBeLessThanOrEqual(6)
      expect(f.calls.filter((url) => url.searchParams.has('upc'))).toHaveLength(1)
    },
  )

  it.each(['guest', 'solo', 'twoExact', 'country', 'sideTrack', 'upc', 'pages'] as const)(
    'rejects %s evidence',
    async (conflict) => {
      const f = fixture(conflict)
      await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
      expect(f.calls.length).toBeLessThanOrEqual(6)
    },
  )
})
