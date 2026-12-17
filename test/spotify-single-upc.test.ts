import { describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration } from '../src/shared/spotify-resolver'

const trackId = '1692289314'
const albumId = '152aae60-aba2-43f4-8cf1-1f90d126ab5d'
const candidateId = 'bf9c861e-d011-43f7-baa5-90282e0877d8'
const artistId = 'b274ca95-5470-4be6-b0df-f1195d0dc829'
const spotifyUrl = 'https://open.spotify.com/track/12usPU2WnqgCHAW1EK2dfd'
const jpCollection = {
  wrapperType: 'collection',
  collectionId: 1692289095,
  artistId: 1289607378,
  artistName: 'キタニタツヤ',
  collectionName: '青のすみか - Single',
  trackCount: 1,
  releaseDate: '2023-07-07T07:00:00Z',
}
const jpTrack = {
  wrapperType: 'track',
  kind: 'song',
  trackId: 1692289314,
  artistId: 1289607378,
  artistName: 'キタニタツヤ',
  collectionId: 1692289095,
  collectionName: '青のすみか - Single',
  trackName: '青のすみか',
  trackCount: 1,
  discNumber: 1,
  trackNumber: 1,
  trackTimeMillis: 196466,
  releaseDate: '2023-07-07T12:00:00Z',
}
const ep = {
  ...jpCollection,
  collectionId: 1696260188,
  collectionName: '青のすみか - EP',
  trackCount: 4,
  releaseDate: '2023-07-19T07:00:00Z',
}
const epTracks = [
  {
    ...jpTrack,
    trackId: 1696260191,
    collectionId: ep.collectionId,
    collectionName: ep.collectionName,
    trackCount: 4,
    releaseDate: '2023-07-07T12:00:00Z',
    trackNumber: 1,
  },
  {
    ...jpTrack,
    trackId: 1696260194,
    collectionId: ep.collectionId,
    collectionName: ep.collectionName,
    trackCount: 4,
    releaseDate: '2023-07-19T12:00:00Z',
    trackNumber: 2,
    trackName: '素敵なしゅうまつを!',
    trackTimeMillis: 180000,
  },
  {
    ...jpTrack,
    trackId: 1696260318,
    collectionId: ep.collectionId,
    collectionName: ep.collectionName,
    trackCount: 4,
    releaseDate: '2023-07-19T12:00:00Z',
    trackNumber: 3,
    trackName: 'ラブソング (cover)',
    trackTimeMillis: 190000,
  },
  {
    ...jpTrack,
    trackId: 1696260321,
    collectionId: ep.collectionId,
    collectionName: ep.collectionName,
    trackCount: 4,
    releaseDate: '2023-07-19T12:00:00Z',
    trackNumber: 4,
    trackName: '青のすみか (Instrumental)',
    trackTimeMillis: 196466,
  },
]
const spotifyTrack = {
  id: candidateId,
  trackTitle: '青のすみか',
  artists: [{ id: artistId, name: 'Tatsuya Kitani', href: 'https://open.spotify.com/artist/7mvhRvEAHiCTQHUnH7fgnv' }],
  durationMs: 196466,
  isrc: 'JPU902302107',
  href: spotifyUrl,
  availableCountries: 'JP,US',
}
const reccoAlbum = {
  id: albumId,
  name: '青のすみか',
  artists: spotifyTrack.artists,
  totalTracks: 1,
  availableCountries: 'JP,US',
  releaseDateFormat: 'day',
  releaseDate: '2023-07-07',
  upc: '4547366628210',
}

function fixture(upcRows: unknown[] = [ep, ...epTracks, jpCollection, jpTrack]) {
  const calls: URL[] = []
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com' && url.searchParams.has('upc'))
      return Response.json({ resultCount: upcRows.length, results: upcRows })
    if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'us')
      return Response.json({
        resultCount: 1,
        results: [{ ...jpTrack, trackName: 'Where Our Blue Is', artistName: 'Tatsuya Kitani' }],
      })
    if (url.hostname === 'itunes.apple.com') return Response.json({ resultCount: 2, results: [jpCollection, jpTrack] })
    if (url.pathname.endsWith('/track/search')) return Response.json({ totalPages: 5, content: [spotifyTrack] })
    if (url.pathname.endsWith(`/track/${candidateId}/album`))
      return Response.json({ totalPages: 1, content: [reccoAlbum] })
    if (url.pathname.endsWith(`/album/${albumId}/track`))
      return Response.json({ totalPages: 1, content: [spotifyTrack] })
    return new Response('', { status: 404 })
  })
  return { calls, fetcher }
}

describe('single UPC shared with a later Apple EP', () => {
  const input = {
    title: '青のすみか',
    artist: 'キタニタツヤ',
    appleMusicUrl: `https://music.apple.com/jp/album/blue/1692289095?i=${trackId}`,
  }
  it('identifies the unique original single regardless of UPC result order', async () => {
    for (const rows of [
      [ep, ...epTracks, jpCollection, jpTrack],
      [jpCollection, jpTrack, ep, ...epTracks],
    ]) {
      const { calls, fetcher } = fixture(rows)
      await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(spotifyUrl)
      expect(calls.filter((url) => url.searchParams.has('upc'))).toHaveLength(1)
      expect(calls).toHaveLength(6)
    }
  })
  it.each([
    [
      'same release day',
      [
        { ...ep, releaseDate: '2023-07-07T07:00:00Z' },
        ...epTracks.map((row) => ({ ...row, releaseDate: '2023-07-07T12:00:00Z' })),
        jpCollection,
        jpTrack,
      ],
    ],
    [
      'an earlier companion release',
      [{ ...ep, releaseDate: '2023-07-06T07:00:00Z' }, ...epTracks, jpCollection, jpTrack],
    ],
    [
      'a conflicting checksum-valid companion barcode',
      [{ ...ep, upc: '100000000009' }, ...epTracks, jpCollection, jpTrack],
    ],
    [
      'a conflicting checksum-valid original barcode',
      [ep, ...epTracks, { ...jpCollection, upc: '100000000009' }, jpTrack],
    ],
    ['a contradictory explicit original EAN', [ep, ...epTracks, { ...jpCollection, ean: '4006381333932' }, jpTrack]],
    [
      'wrong other artist',
      [
        { ...ep, artistId: 42, artistName: 'Other' },
        ...epTracks.map((row) => ({ ...row, artistId: 42, artistName: 'Other' })),
        jpCollection,
        jpTrack,
      ],
    ],
    ['incomplete EP roster', [ep, ...epTracks.slice(1), jpCollection, jpTrack]],
    ['duplicate target', [ep, ...epTracks, jpCollection, jpTrack, jpTrack]],
  ] as const)('declines %s', async (_name, rows) => {
    const { fetcher } = fixture([...rows])
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBeNull()
  })
})
