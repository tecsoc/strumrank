import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration } from '../src/shared/spotify-resolver'

const artistId = '223e4567-e89b-42d3-a456-426614174001'
const singleAlbumId = '323e4567-e89b-42d3-a456-426614174002'
const originalAlbumId = '323e4567-e89b-42d3-a456-426614174003'
const candidateId = '423e4567-e89b-42d3-a456-426614174004'
const artistHref = 'https://open.spotify.com/artist/1234567890123456789012'
const candidateHref = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const isrc = 'JPPO02202252'
const annotatedTitle = '私は最強 - ウタ from ONE PIECE FILM RED'
const originalTitle = "I'm invincible"
const input = {
  title: '私は最強',
  artist: 'Ado',
  appleMusicUrl: 'https://music.apple.com/jp/album/uta-no-uta/800?i=123',
}
type Bad =
  | 'candidateAmbiguous'
  | 'suffix'
  | 'singleDate'
  | 'singleArtist'
  | 'appleTitle'
  | 'appleTrackNumber'
  | 'originalAmbiguous'
  | 'rosterIsrc'
  | 'rosterDuration'
  | 'wrongOriginalTitle'
  | 'originalPages'
  | 'roleVersion'

function fixture(bad?: Bad) {
  const calls: URL[] = []
  const originalCollection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: 'Ado',
    collectionName: 'ウタの歌 ONE PIECE FILM RED',
    trackCount: 3,
    releaseDate: '2022-10-19',
  }
  const jp = {
    wrapperType: 'track',
    kind: 'song',
    trackId: 123,
    artistId: 42,
    artistName: 'Ado',
    collectionId: 800,
    collectionName: originalCollection.collectionName,
    trackName: '私は最強',
    trackTimeMillis: 257079,
    trackNumber: 2,
    discNumber: 1,
    releaseDate: '2022-09-06',
  }
  const us = {
    ...jp,
    trackName: originalTitle,
    collectionName: "Uta's Songs ONE PIECE FILM RED",
  }
  const artist = { id: artistId, name: 'Ado', href: artistHref }
  const candidate = {
    id: candidateId,
    trackTitle: bad === 'roleVersion' ? '私は最強 - ウタ Remix from ONE PIECE FILM RED' : annotatedTitle,
    artists: [artist],
    href: candidateHref,
    isrc,
    durationMs: 257914,
    availableCountries: ['JP'],
  }
  const single = {
    id: singleAlbumId,
    name: '私は最強 (ウタ from ONE PIECE FILM RED)',
    artists: [artist],
    totalTracks: 1,
    availableCountries: ['JP'],
    releaseDateFormat: 'day',
    releaseDate: '2022-09-06',
    upc: '00602448087652',
  }
  const original = {
    id: originalAlbumId,
    name: originalCollection.collectionName,
    artists: [artist],
    totalTracks: 3,
    availableCountries: ['JP'],
    releaseDateFormat: 'day',
    releaseDate: '2022-10-19',
  }
  const upcCollection = {
    wrapperType: 'collection',
    collectionId: 801,
    artistId: 42,
    artistName: 'Ado',
    collectionName: "I'm invincible (UTA from ONE PIECE FILM RED) - Single",
    trackCount: 1,
    releaseDate: '2022-09-06',
    upc: single.upc,
  }
  const singleTrack = {
    wrapperType: 'track',
    kind: 'song',
    trackId: 124,
    artistId: 42,
    artistName: 'Ado',
    collectionId: 801,
    collectionName: '私は最強 (ウタ from ONE PIECE FILM RED) - Single',
    trackName: bad === 'appleTitle' ? '私は最強' : '私は最強 (ウタ from ONE PIECE FILM RED)',
    trackTimeMillis: 257914,
    trackNumber: bad === 'appleTrackNumber' ? 2 : 1,
    releaseDate: '2022-09-06',
  }
  const roster = [
    {
      id: candidateId,
      trackTitle: '新時代',
      artists: [artist],
      href: candidateHref,
      isrc: 'JPABC2200001',
      durationMs: 234000,
      availableCountries: ['JP'],
      reccoAlbumId: originalAlbumId,
    },
    {
      id: '423e4567-e89b-42d3-a456-426614174005',
      trackTitle: bad === 'wrongOriginalTitle' ? '私は最強' : originalTitle,
      artists: [artist],
      href: 'https://open.spotify.com/track/1123456789ABCDEFGHIJKL',
      isrc: bad === 'rosterIsrc' ? 'JPABC2200001' : isrc,
      durationMs: bad === 'rosterDuration' ? 257081 : 257079,
      availableCountries: ['JP'],
      reccoAlbumId: originalAlbumId,
    },
    {
      id: '423e4567-e89b-42d3-a456-426614174006',
      trackTitle: '逆光',
      artists: [artist],
      href: 'https://open.spotify.com/track/2123456789ABCDEFGHIJKL',
      isrc: 'JPABC2200002',
      durationMs: 238000,
      availableCountries: ['JP'],
      reccoAlbumId: originalAlbumId,
    },
  ]
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.has('upc')) return Response.json({ results: [upcCollection, singleTrack] })
      if (url.searchParams.get('country') === 'us') return Response.json({ results: [us] })
      return Response.json({
        results: [
          originalCollection,
          jp,
          {
            ...jp,
            trackId: 125,
            trackName: '新時代',
            trackTimeMillis: 234000,
            trackNumber: 1,
            releaseDate: '2022-10-19',
          },
          {
            ...jp,
            trackId: 126,
            trackName: '逆光',
            trackTimeMillis: 238000,
            trackNumber: 3,
            releaseDate: '2022-10-19',
          },
        ],
      })
    }
    if (url.pathname === '/v1/track/search')
      return Response.json({
        totalPages: bad === 'suffix' ? 2 : 1,
        content:
          bad === 'candidateAmbiguous'
            ? [candidate, { ...candidate, id: '423e4567-e89b-42d3-a456-426614174007' }]
            : [candidate],
      })
    if (url.pathname === `/v1/track/${candidateId}/album`)
      return Response.json({
        totalPages: 1,
        content: [
          bad === 'singleDate'
            ? { ...single, releaseDate: '2022-10-19' }
            : bad === 'singleArtist'
              ? { ...single, artists: [{ ...artist, id: originalAlbumId }] }
              : single,
        ],
      })
    if (url.pathname === '/v1/album/search')
      return Response.json({
        totalPages: bad === 'originalPages' ? 2 : 1,
        content:
          bad === 'originalAmbiguous'
            ? [original, { ...original, id: '323e4567-e89b-42d3-a456-426614174007' }]
            : [original],
      })
    if (url.pathname === `/v1/album/${originalAlbumId}/track`) return Response.json({ totalPages: 1, content: roster })
    return new Response(null, { status: 404 })
  }
  return { fetcher, calls, us, originalCollection }
}

describe('early soundtrack release verification', () => {
  it('returns only the verified JP soundtrack single after four independent proofs', async () => {
    const f = fixture()
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBe(candidateHref)
    expect(f.calls).toHaveLength(7)
    expect(f.calls.map((url) => url.pathname)).toEqual([
      '/lookup',
      '/lookup',
      '/v1/track/search',
      `/v1/track/${candidateId}/album`,
      '/lookup',
      '/v1/album/search',
      `/v1/album/${originalAlbumId}/track`,
    ])
    expect(f.calls[5]?.searchParams.get('searchText')).toBe(f.originalCollection.collectionName)
    expect(f.calls[4]?.searchParams.get('upc')).toBe('00602448087652')
  })

  it('uses a paginated first search only as a candidate for exact release proofs', async () => {
    const f = fixture('suffix')
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBe(candidateHref)
    expect(f.calls).toHaveLength(7)
  })

  it.each([
    'candidateAmbiguous',
    'singleDate',
    'singleArtist',
    'appleTitle',
    'appleTrackNumber',
    'originalAmbiguous',
    'rosterIsrc',
    'rosterDuration',
    'wrongOriginalTitle',
    'originalPages',
  ] as const)('rejects %s', async (bad) => {
    const f = fixture(bad)
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
  })

  it('does not attempt the route unless the work title is the exact suffix of both Apple album names', async () => {
    const f = fixture()
    f.us.collectionName = "Uta's Songs FILM RED"
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
    expect(f.calls.some((url) => url.pathname === `/v1/track/${candidateId}/album`)).toBe(false)
  })
})
