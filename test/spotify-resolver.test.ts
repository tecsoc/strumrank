import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'
import { createDb } from '../src/worker/db/client'
import { enrichSong } from '../src/worker/musicbrainz'
import { getSong, registerSong } from '../src/worker/songs'

const appleUrl = 'https://music.apple.com/jp/album/flowers/900?i=123'
const spotifyUrl = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const artistId = '223e4567-e89b-42d3-a456-426614174001'
const trackId = '123e4567-e89b-42d3-a456-426614174000'

const appleTrack = (overrides: Record<string, unknown> = {}) => ({
  wrapperType: 'track',
  trackId: 123,
  artistId: 456,
  trackName: '花と猫！',
  artistName: '歌手',
  collectionId: 900,
  collectionName: '花と猫！ - Single',
  trackTimeMillis: 200_000,
  releaseDate: '2020-01-02',
  trackCount: 3,
  ...overrides,
})

const appleRows = [
  {
    wrapperType: 'collection',
    collectionId: 900,
    artistId: 456,
    collectionName: '花と猫！ - Single',
    trackCount: 3,
    releaseDate: '2020-01-02',
  },
  appleTrack(),
  appleTrack({ trackId: 124, trackName: '二曲目', trackTimeMillis: 190_000 }),
  appleTrack({ trackId: 125, trackName: '三曲目', trackTimeMillis: 210_000 }),
]

const reccoTrack = (overrides: Record<string, unknown> = {}) => ({
  id: trackId,
  trackTitle: '花と猫!',
  artists: [{ id: artistId, name: '歌手' }],
  durationMs: 200_030,
  isrc: 'JPABC2012345',
  href: `${spotifyUrl}?si=private`,
  availableCountries: 'US,JP',
  ...overrides,
})

const reccoAlbum = (overrides: Record<string, unknown> = {}) => ({
  id: '323e4567-e89b-42d3-a456-426614174003',
  name: '花と猫！ - Single',
  artists: [{ id: artistId, name: '歌手' }],
  totalTracks: 3,
  availableCountries: 'JP,US',
  releaseDateFormat: 'day',
  releaseDate: '2020-01-03',
  ...overrides,
})

function mockFetch(
  options: {
    jpRows?: unknown[]
    usRows?: unknown[]
    tracks?: unknown[]
    albums?: unknown[]
    statusFor?: (url: URL) => number | undefined
    trackSearch?: (url: URL) => unknown[]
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
      if (url.searchParams.get('country') === 'us') return Response.json({ results: options.usRows ?? [appleTrack()] })
      return Response.json({ results: options.jpRows ?? appleRows })
    }
    if (url.pathname.endsWith('/track/search')) {
      const content = options.trackSearch?.(url) ?? options.tracks ?? [reccoTrack()]
      return Response.json({ totalPages: 1, content })
    }
    if (url.pathname.endsWith(`/track/${trackId}/album`))
      return Response.json({ content: options.albums ?? [reccoAlbum()] })
    return new Response('', { status: 404 })
  })
  return { fetcher, calls, initCalls }
}

describe('Spotify track resolver', () => {
  it('名寄せ時に MusicBrainz に情報がなければ、確認できたリンクを曲詳細に公開する', async () => {
    const db = createDb(env.DB)
    const { id } = await registerSong(db, {
      itunesTrackId: 123,
      title: '花と猫！',
      artist: '歌手',
      appleMusicUrl: appleUrl,
    })
    const { fetcher, calls } = mockFetch()
    await enrichSong(db, id, {
      sleep: async () => {},
      fetch: async (input, init) =>
        new URL(String(input)).hostname === 'musicbrainz.org'
          ? Response.json({ recordings: [] })
          : fetcher(input, init),
    })
    expect(await getSong(db, id, null)).toMatchObject({ song: { spotifyUrl } })
    expect(calls).toHaveLength(4)
  })

  it('登録時は同じ時間でも複数の録音候補がある曲を確定しない', async () => {
    const { fetcher, calls } = mockFetch({
      tracks: [reccoTrack(), reccoTrack({ id: '523e4567-e89b-42d3-a456-426614174004', isrc: 'JPABC2012346' })],
    })
    await expect(
      resolveSpotifyForRegistration({ title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl }, undefined, fetcher),
    ).resolves.toBeNull()
    expect(calls.at(-1)?.pathname).toBe('/v1/track/search')
  })
  it('matches one Japan-available recording and validates the album before returning its safe URL', async () => {
    const { fetcher, calls, initCalls } = mockFetch()
    await expect(
      resolveSpotifyTrack({ title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl }, undefined, fetcher),
    ).resolves.toBe(spotifyUrl)
    expect(calls.map((url) => `${url.origin}${url.pathname}`)).toEqual([
      'https://itunes.apple.com/lookup',
      'https://itunes.apple.com/lookup',
      'https://api.reccobeats.com/v1/track/search',
      `https://api.reccobeats.com/v1/track/${trackId}/album`,
    ])
    for (const init of initCalls) {
      expect(init).toMatchObject({
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      })
    }
  })

  it('rejects absent, malformed, and attacker-controlled Apple links before network access', async () => {
    const { fetcher } = mockFetch()
    for (const appleMusicUrl of [
      undefined,
      'https://music.apple.com.attacker.test/jp/album/x/900?i=123',
      'http://music.apple.com/jp/album/x/900?i=123',
      'https://music.apple.com/jp/album/x/900',
    ]) {
      await expect(
        resolveSpotifyTrack({ title: '花と猫！', artist: '歌手', appleMusicUrl }, undefined, fetcher),
      ).resolves.toBeNull()
    }
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('rejects an Apple title or artist mismatch and an ambiguous same-recording sibling', async () => {
    for (const jpRows of [
      [appleRows[0], appleTrack({ trackName: '別の曲' }), ...appleRows.slice(2)],
      [appleRows[0], appleTrack({ artistName: '別の歌手' }), ...appleRows.slice(2)],
      [appleRows[0], appleTrack(), appleTrack({ trackId: 124 }), ...appleRows.slice(2)],
    ]) {
      const { fetcher } = mockFetch({ jpRows })
      await expect(
        resolveSpotifyTrack({ title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl }, undefined, fetcher),
      ).resolves.toBeNull()
      expect(fetcher).toHaveBeenCalledTimes(1)
    }
  })

  it('rejects wrong singer, recording length, Japan availability, and unsafe Spotify URLs', async () => {
    for (const override of [
      { artists: [{ id: artistId, name: '別歌手' }] },
      { durationMs: 200_041 },
      { availableCountries: 'US' },
      { href: 'https://open.spotify.com.attacker.test/track/0123456789ABCDEFGHIJKL' },
    ]) {
      const { fetcher } = mockFetch({ tracks: [reccoTrack(override)] })
      await expect(
        resolveSpotifyTrack({ title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl }, undefined, fetcher),
      ).resolves.toBeNull()
    }
  })

  it('rejects live, foreign, and differently dated album editions', async () => {
    for (const album of [
      reccoAlbum({ name: '花と猫！ (Live)' }),
      reccoAlbum({ availableCountries: 'US' }),
      reccoAlbum({ releaseDate: '2020-01-10' }),
    ]) {
      const { fetcher } = mockFetch({ albums: [album] })
      await expect(
        resolveSpotifyTrack({ title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl }, undefined, fetcher),
      ).resolves.toBeNull()
    }
  })

  it('uses a verified US localized track title when the Japanese title is too short to search', async () => {
    const shortRows = [
      {
        wrapperType: 'collection',
        collectionId: 900,
        artistId: 456,
        collectionName: '猫',
        trackCount: 3,
        releaseDate: '2020-01-02',
      },
      appleTrack({ trackName: '猫', collectionName: '猫' }),
      appleTrack({ trackId: 124, trackName: '二曲目', collectionName: '猫', trackTimeMillis: 190_000 }),
      appleTrack({ trackId: 125, trackName: '三曲目', collectionName: '猫', trackTimeMillis: 210_000 }),
    ]
    const { fetcher, calls } = mockFetch({
      jpRows: shortRows,
      usRows: [appleTrack({ trackName: 'Cat', artistName: 'Singer', collectionName: 'The Cats' })],
      tracks: [reccoTrack({ trackTitle: 'Cat', artists: [{ id: artistId, name: 'Singer' }] })],
      albums: [reccoAlbum({ name: 'The Cats', artists: [{ id: artistId, name: 'Singer' }] })],
    })
    await expect(
      resolveSpotifyTrack({ title: '猫', artist: '歌手', appleMusicUrl: appleUrl }, undefined, fetcher),
    ).resolves.toBe(spotifyUrl)
    expect(calls.find((url) => url.pathname.endsWith('/track/search'))?.searchParams.get('searchText')).toBe('Cat')
  })

  it('stops registration matching on an upstream 429 before album fallback', async () => {
    const { fetcher, calls } = mockFetch({
      statusFor: (url) => (url.pathname.endsWith('/track/search') ? 429 : undefined),
    })
    await expect(
      resolveSpotifyForRegistration({ title: '花と猫！', artist: '歌手', appleMusicUrl: appleUrl }, undefined, fetcher),
    ).resolves.toBeNull()
    expect(calls.some((url) => url.pathname.endsWith('/album/search'))).toBe(false)
  })
})
