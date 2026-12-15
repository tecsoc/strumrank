import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration } from '../src/shared/spotify-resolver'

const singerId = '223e4567-e89b-42d3-a456-426614174001'
const guestId = '323e4567-e89b-42d3-a456-426614174002'
const albumId = '423e4567-e89b-42d3-a456-426614174003'
const trackId = '523e4567-e89b-42d3-a456-426614174004'
const singerHref = 'https://open.spotify.com/artist/1234567890123456789012'
const trackHref = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const upc = '4988044896246'
const input = {
  title: 'オーシャンゼリゼ',
  artist: '宮 武弘',
  appleMusicUrl: 'https://music.apple.com/jp/album/example/800?i=123',
}
type Bad =
  | 'artist'
  | 'artistHref'
  | 'albumDate'
  | 'albumCountry'
  | 'albumName'
  | 'upc'
  | 'duplicate'
  | 'missingSong'
  | 'duration'
  | 'isrc'
  | 'url'
  | 'guest'
  | 'extraGuest'
  | 'wrongGuest'
  | 'duplicateId'
  | 'trackCountry'
  | 'duplicateCandidate'
  | 'appleAlias'
  | 'paged'
  | 'inconsistentHref'
function fixture(bad?: Bad) {
  const calls: URL[] = []
  const appleTracks = [
    'オーシャンゼリゼ',
    '雨の日',
    '朝の歌',
    'アウトドア日和',
    '風の道',
    'トモステラス feat. P.O.P',
    '夕暮れ',
  ].map((name, i) => ({
    wrapperType: 'track',
    kind: 'song',
    trackId: 123 + i,
    artistId: 42,
    artistName: '宮 武弘',
    collectionId: 800,
    collectionName: 'アウトドア日和',
    trackName: name,
    trackTimeMillis: 200000 + i * 10000,
    trackNumber: i + 1,
    discNumber: 1,
  }))
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: '宮 武弘',
    collectionName: 'GOOD DAY FOR OUTDOOR',
    trackCount: 7,
    releaseDate: '2021-05-12',
    upc,
  }
  const artists = [
    {
      id: bad === 'artist' ? guestId : singerId,
      name: 'miya takehiro',
      ...(bad === 'artistHref' ? { href: 'https://example.com/artist/1' } : { href: singerHref }),
    },
  ]
  const search = {
    id: trackId,
    trackTitle: input.title,
    artists,
    durationMs: 200000,
    isrc: 'JPABC2012345',
    href: trackHref,
    availableCountries: 'JP',
  }
  const album = {
    id: albumId,
    name: bad === 'albumName' ? '別の盤' : 'アウトドア日和',
    artists,
    totalTracks: 7,
    availableCountries: bad === 'albumCountry' ? 'US' : 'JP',
    releaseDateFormat: 'day',
    releaseDate: bad === 'albumDate' ? '2021-05-13' : '2021-05-12',
    upc,
  }
  const roster = appleTracks.map((song, i) => ({
    id:
      bad === 'duplicateId' && i === 1
        ? trackId
        : i === 0
          ? trackId
          : `623e4567-e89b-42d3-a456-${String(i + 1).padStart(12, '0')}`,
    trackTitle: bad === 'missingSong' && i === 2 ? '別曲' : song.trackName,
    artists:
      i === 2 && bad === 'inconsistentHref'
        ? [{ ...artists[0], href: 'https://open.spotify.com/artist/AAAAAAAAAAAAAAAAAAAAAA' }]
        : i === 5 && bad !== 'guest'
          ? [
              ...artists,
              { id: bad === 'wrongGuest' ? singerId : guestId, name: bad === 'wrongGuest' ? 'Other' : 'P.O.P' },
              ...(bad === 'extraGuest' ? [{ id: '723e4567-e89b-42d3-a456-426614174002', name: 'Other' }] : []),
            ]
          : artists,
    durationMs: song.trackTimeMillis + (i === 0 && bad === 'duration' ? 2 : 0),
    isrc: i === 0 ? (bad === 'isrc' ? 'INVALID' : search.isrc) : `JPABC20${String(i).padStart(5, '0')}`,
    href:
      i === 0
        ? bad === 'url'
          ? 'https://example.com/track/1'
          : trackHref
        : `https://open.spotify.com/track/${String(i + 1).padStart(22, 'A')}`,
    availableCountries: bad === 'trackCountry' && i === 2 ? 'US' : 'JP',
    reccoAlbumId: albumId,
  }))
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.has('upc'))
        return Response.json({ results: bad === 'upc' ? [] : [collection, ...appleTracks] })
      if (url.searchParams.get('country') === 'us')
        return Response.json({
          results: [{ ...appleTracks[0], artistName: bad === 'appleAlias' ? 'Miya Takehiro' : '宮 武弘' }],
        })
      return Response.json({ results: [collection, ...appleTracks] })
    }
    if (url.pathname.endsWith('/track/search'))
      return Response.json({
        totalPages: bad === 'paged' ? 2 : 1,
        content:
          bad === 'duplicateCandidate'
            ? [
                search,
                {
                  ...search,
                  id: '723e4567-e89b-42d3-a456-426614174002',
                  href: 'https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAAA',
                },
              ]
            : [search],
      })
    if (url.pathname.endsWith(`/track/${trackId}/album`)) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname.endsWith(`/album/${albumId}/track`)) {
      const first = roster[0]
      if (!first) throw new Error('Missing fixture track')
      return Response.json({ totalPages: 1, content: bad === 'duplicate' ? [...roster, first] : roster })
    }
    return new Response(null, { status: 404 })
  }
  return { fetcher, calls }
}
describe('localized artist release proof', () => {
  it('matches a single English artist candidate to the exact Japanese Apple release', async () => {
    const f = fixture()
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBe(trackHref)
    expect(f.calls.filter((url) => url.hostname === 'api.reccobeats.com')).toHaveLength(3)
  })
  it.each([
    'artist',
    'artistHref',
    'albumDate',
    'albumCountry',
    'albumName',
    'upc',
    'duplicate',
    'missingSong',
    'duration',
    'isrc',
    'url',
    'guest',
    'extraGuest',
    'wrongGuest',
    'duplicateId',
    'trackCountry',
    'duplicateCandidate',
    'paged',
    'inconsistentHref',
  ] as const)('rejects %s mismatch', async (bad) => {
    const f = fixture(bad)
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
  })
})
