import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

const songId = '123e4567-e89b-42d3-a456-426614174000'
const reccoArtistId = '223e4567-e89b-42d3-a456-426614174001'
const appleArtistId = 1489581870
const spotifyArtistHref = 'https://open.spotify.com/artist/1qM11R4ylJyQiPJ0DffE9z'
const albumId = '323e4567-e89b-42d3-a456-426614174002'
const spotifyUrl = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const upc = '123456789012'
const appleCollection = {
  wrapperType: 'collection',
  collectionId: 800,
  artistId: appleArtistId,
  artistName: '幾田りら',
  collectionName: 'Sketch',
  trackCount: 11,
  releaseDate: '2023-03-08',
}
const appleSongs = Array.from({ length: 11 }, (_, index) => ({
  wrapperType: 'track',
  kind: 'song',
  trackId: 123 + index,
  artistId: appleArtistId,
  artistName: '幾田りら',
  trackName: index === 0 ? 'Answer' : `Song ${index + 1}`,
  collectionId: 800,
  collectionName: 'Sketch',
  trackTimeMillis: 200000 + index * 1000,
  trackNumber: index + 1,
  discNumber: 1,
}))
const reccoAlbum = {
  id: albumId,
  name: 'Sketch',
  artists: [{ id: reccoArtistId, name: 'Lilas Ikuta', href: spotifyArtistHref }],
  totalTracks: 11,
  availableCountries: 'JP',
  releaseDateFormat: 'day',
  releaseDate: '2023-03-08',
  upc,
}
const reccoSongs = appleSongs.map((song, index) => ({
  id: index === 0 ? songId : `423e4567-e89b-42d3-a456-${String(index).padStart(12, '0')}`,
  reccoAlbumId: albumId,
  trackTitle: song.trackName,
  artists: [{ id: reccoArtistId, name: 'Lilas Ikuta', href: spotifyArtistHref }],
  durationMs: song.trackTimeMillis,
  isrc: index === 0 ? 'JPABC2012345' : `JPABC20${String(index).padStart(5, '0')}`,
  href: index === 0 ? spotifyUrl : `https://open.spotify.com/track/${String(index).padStart(22, 'A')}`,
  availableCountries: 'JP',
}))

function fixture(
  options: {
    releaseDate?: string
    artist?: string
    artistHref?: string
    albumArtistHref?: string
    rosterArtistHref?: string
    appleArtistId?: number
    targetDuration?: number
    reverse?: boolean
    duplicate?: boolean
    title?: string
    pagedBroad?: boolean
  } = {},
) {
  const calls: URL[] = []
  const title = options.title ?? 'Answer'
  const songs = appleSongs.map((song, index) => ({
    ...song,
    artistId: options.appleArtistId ?? appleArtistId,
    ...(index === 0 ? { trackName: title } : {}),
  }))
  const collection = { ...appleCollection, artistId: options.appleArtistId ?? appleArtistId }
  const album = {
    ...reccoAlbum,
    artists: [{ id: reccoArtistId, name: 'Lilas Ikuta', href: options.albumArtistHref ?? spotifyArtistHref }],
  }
  const roster = reccoSongs.map((song, index) => ({
    ...song,
    ...(index === 0 ? { trackTitle: title } : {}),
    artists: [{ id: reccoArtistId, name: 'Lilas Ikuta', href: options.rosterArtistHref ?? spotifyArtistHref }],
  }))
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us')
        return Response.json({ results: [{ ...songs[0], artistName: 'Lilas' }] })
      if (url.searchParams.has('upc'))
        return Response.json({ results: options.reverse === false ? [] : [collection, ...songs] })
      return Response.json({ results: [collection, ...songs] })
    }
    if (url.pathname.endsWith('/track/search')) {
      const artist = options.artist ?? 'Lilas Ikuta'
      const target = {
        id: songId,
        trackTitle: title,
        artists: [{ id: reccoArtistId, name: artist, href: options.artistHref ?? spotifyArtistHref }],
        durationMs: options.targetDuration ?? 200000,
        isrc: 'JPABC2012345',
        href: spotifyUrl,
        availableCountries: 'JP',
      }
      return Response.json({
        totalPages: options.pagedBroad && !url.searchParams.has('artist') ? 7 : 1,
        content: options.duplicate ? [target, target] : [target],
      })
    }
    if (url.pathname.endsWith(`/track/${songId}/album`))
      return Response.json({
        totalPages: 1,
        content: [{ ...album, releaseDate: options.releaseDate ?? album.releaseDate }],
      })
    if (url.pathname.endsWith(`/album/${albumId}/track`)) return Response.json({ totalPages: 1, content: roster })
    return new Response(null, { status: 404 })
  }
  return { fetcher, calls }
}

describe('Spotify official US artist edition fallback', () => {
  it('resolves the Sketch track after verifying all 11 songs against the exact Apple UPC', async () => {
    const { fetcher, calls } = fixture()
    const input = {
      title: 'Answer',
      artist: '幾田りら',
      appleMusicUrl: 'https://music.apple.com/jp/album/sketch/800?i=123',
    }
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(spotifyUrl)
    expect(calls.some((url) => url.searchParams.get('upc') === upc)).toBe(true)
    await expect(resolveSpotifyTrack(input, undefined, fetcher)).resolves.toBeNull()
  })
  it.each([
    ['unverified project alias', { artist: 'Lilas Project' }],
    ['unverified cover band alias', { artist: 'Lilas Cover Band' }],
    ['non-exact legacy artist name', { artist: 'lilas ikuta' }],
    ['wrong Apple artist ID', { appleArtistId: 1489581871 }],
    ['wrong Spotify artist URL', { artistHref: 'https://open.spotify.com/artist/0000000000000000000000' }],
    ['wrong album artist URL', { albumArtistHref: 'https://open.spotify.com/artist/0000000000000000000000' }],
    ['wrong roster artist URL', { rosterArtistHref: 'https://open.spotify.com/artist/0000000000000000000000' }],
    ['not an exact one millisecond recording', { targetDuration: 200002 }],
    ['one day release date mismatch', { releaseDate: '2023-03-09' }],
    ['missing Apple UPC reverse match', { reverse: false }],
  ])('rejects a fallback with %s', async (_label, options) => {
    const { fetcher } = fixture(options)
    await expect(
      resolveSpotifyForRegistration(
        {
          title: 'Answer',
          artist: '幾田りら',
          appleMusicUrl: 'https://music.apple.com/jp/album/sketch/800?i=123',
        },
        undefined,
        fetcher,
      ),
    ).resolves.toBeNull()
  })
  it('deduplicates the same alternate search candidate', async () => {
    const { fetcher } = fixture({ duplicate: true })
    await expect(
      resolveSpotifyForRegistration(
        {
          title: 'Answer',
          artist: '幾田りら',
          appleMusicUrl: 'https://music.apple.com/jp/album/sketch/800?i=123',
        },
        undefined,
        fetcher,
      ),
    ).resolves.toBe(spotifyUrl)
  })
  it('confirms a candidate from the complete artist-filtered page after broad results are paginated', async () => {
    const { fetcher, calls } = fixture({ title: 'ハミング', pagedBroad: true })
    await expect(
      resolveSpotifyForRegistration(
        {
          title: 'ハミング',
          artist: '幾田りら',
          appleMusicUrl: 'https://music.apple.com/jp/album/sketch/800?i=123',
        },
        undefined,
        fetcher,
      ),
    ).resolves.toBe(spotifyUrl)
    expect(calls.filter((url) => url.pathname.endsWith('/track/search'))).toHaveLength(2)
    expect(calls.filter((url) => url.pathname.endsWith('/track/search'))[1]?.searchParams.get('artist')).toBe('Lilas')
  })
})
