import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { sameAppleDisplayMetadata } from '../src/shared/spotify-identity'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'
import { createDb } from '../src/worker/db/client'
import { type Deps, processPending } from '../src/worker/musicbrainz'
import { getSong, registerSong } from '../src/worker/songs'

const appleUrl = 'https://music.apple.com/jp/album/night-drive/900?i=123'
const targetUrl = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const singerId = '223e4567-e89b-42d3-a456-426614174001'
const targetId = '123e4567-e89b-42d3-a456-426614174000'
const targetIsrc = 'JPABC2012345'
const upc = '123456789012'

const song = (overrides: Record<string, unknown> = {}) => ({
  wrapperType: 'track',
  trackId: 123,
  artistId: 456,
  artistName: 'Singer',
  trackName: 'Neon Signs',
  collectionId: 900,
  collectionName: 'Night Drive',
  trackTimeMillis: 200_000,
  trackNumber: 1,
  discNumber: 1,
  kind: 'song',
  ...overrides,
})

const collection = (overrides: Record<string, unknown> = {}) => ({
  wrapperType: 'collection',
  collectionId: 900,
  artistId: 456,
  artistName: 'Singer',
  collectionName: 'Night Drive',
  trackCount: 1,
  releaseDate: '2020-01-02',
  ...overrides,
})

const track = (overrides: Record<string, unknown> = {}) => ({
  id: targetId,
  trackTitle: 'Neon Signs',
  artists: [{ id: singerId, name: 'Singer' }],
  durationMs: 200_000,
  isrc: targetIsrc,
  href: targetUrl,
  availableCountries: 'JP,US',
  ...overrides,
})

const album = (overrides: Record<string, unknown> = {}) => ({
  id: '323e4567-e89b-42d3-a456-426614174003',
  name: 'Night Drive',
  artists: [{ id: singerId, name: 'Singer' }],
  totalTracks: 1,
  availableCountries: 'JP,US',
  releaseDateFormat: 'day',
  releaseDate: '2020-01-02',
  upc,
  ...overrides,
})

const input = { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl }
const reissue = track({
  id: '423e4567-e89b-42d3-a456-426614174004',
  href: 'https://open.spotify.com/track/ABCDEFGHIJKL0123456789',
})

function catalog(
  options: {
    aliasStatus?: number
    aliasResponse?: Response
    jp?: unknown[]
    reverse?: unknown[]
    matches?: unknown[]
    pages?: number
    original?: unknown[]
    other?: unknown[]
    roster?: unknown[]
  } = {},
) {
  const jp = options.jp ?? [collection(), song()]
  const calls: URL[] = []
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (options.aliasResponse && url.searchParams.get('country') === 'us') return options.aliasResponse
      if (options.aliasStatus && url.searchParams.get('country') === 'us')
        return new Response(null, { status: options.aliasStatus })
      if (url.searchParams.has('upc')) return Response.json({ results: options.reverse ?? jp })
      return Response.json({ results: url.searchParams.get('country') === 'us' ? [song()] : jp })
    }
    const page = (content: unknown[], totalPages = 1) => Response.json({ totalPages, content })
    switch (url.pathname) {
      case '/v1/track/search':
        return page(options.matches ?? [track()], options.pages ?? 2)
      case `/v1/track/${targetId}/album`:
        return page(options.original ?? [album()])
      case `/v1/track/${reissue.id}/album`:
        return page(options.other ?? [album({ name: 'Night Drive (Remaster)' })])
      case `/v1/album/${album().id}/track`:
        return page(options.roster ?? [track()])
      default:
        return new Response(null, { status: 404 })
    }
  }
  return { fetcher, calls, resolve: () => resolveSpotifyForRegistration(input, undefined, fetcher) }
}

describe('Spotify 収録盤の照合', () => {
  it('登録後に閉じて再訪した場合はクリック時だけ同じ盤を照合する', async () => {
    const db = createDb(env.DB)
    const { id } = await registerSong(db, { itunesTrackId: 123, ...input })
    const { fetcher, calls } = catalog({ matches: [reissue, track()] })
    const workerCalls: string[] = []
    const deps: Deps = {
      sleep: async () => {},
      fetch: async (request) => {
        workerCalls.push(new URL(String(request)).hostname)
        if (workerCalls.at(-1) !== 'musicbrainz.org') throw new Error('unexpected request')
        return Response.json({ recordings: [] })
      },
    }
    expect(await processPending(db, deps)).toBe(id)
    expect(workerCalls).toEqual(['musicbrainz.org'])
    expect(await getSong(db, id, null)).toMatchObject({ song: { spotifyUrl: null } })
    expect(await processPending(db, deps)).toBeNull()

    // リンクボタンを押したときにブラウザが実行する照合を再現する。
    const click = () => resolveSpotifyForRegistration(input, new AbortController().signal, fetcher, 3_000)
    expect(calls).toHaveLength(0)
    await expect(click()).resolves.toBe(targetUrl)
    expect(calls).toHaveLength(7)
    expect(new Set(calls.map((u) => u.href)).size).toBe(7)
    expect(calls.filter((u) => u.pathname.endsWith('/search'))).toHaveLength(1)
    expect(calls.some((u) => u.searchParams.get('upc') === upc)).toBe(true)
    expect(calls.some((u) => u.pathname === `/v1/album/${album().id}/track`)).toBe(true)
    expect(await getSong(db, id, null)).toMatchObject({ song: { spotifyUrl: null } })
  })
  it('米国の別名だけが一時的に取得できない場合は日本の情報を使い、利用制限では直ちに止める', async () => {
    const usUnavailable = catalog({ pages: 1, aliasStatus: 503 })
    await expect(usUnavailable.resolve()).resolves.toBe(targetUrl)
    const cut = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('disconnected'))
        },
      }),
    )
    await expect(catalog({ pages: 1, aliasResponse: cut }).resolve()).resolves.toBe(targetUrl)
    await expect(catalog({ pages: 1, aliasResponse: new Response('{') }).resolve()).resolves.toBeNull()
    const noMatch = catalog({ pages: 1, aliasStatus: 503, matches: [] })
    await expect(noMatch.resolve()).resolves.toBeNull()
    expect(noMatch.calls.filter((u) => u.hostname === 'itunes.apple.com')).toHaveLength(2)
    for (const status of [403, 429]) {
      const limited = catalog({ pages: 1, aliasStatus: status })
      await expect(limited.resolve()).resolves.toBeNull()
      expect(limited.calls).toHaveLength(2)
    }
  })
  it('録音コードが異なる場合や同じ盤が複数ある場合は確定しない', async () => {
    const conflicting = catalog({ matches: [track(), { ...reissue, isrc: 'JPABC2012346' }] })
    await expect(conflicting.resolve()).resolves.toBeNull()
    expect(conflicting.calls.at(-1)?.pathname).toBe('/v1/track/search')
    const ambiguous = catalog({
      matches: [track(), reissue],
      other: [album({ id: '523e4567-e89b-42d3-a456-426614174005' })],
    })
    await expect(ambiguous.resolve()).resolves.toBeNull()
  })
  it('コンピレーションの名義と対象曲の歌手は別々に照合する', async () => {
    const options = {
      jp: [collection({ artistId: 999, artistName: 'Various Artists' }), song()],
      original: [album({ artists: [{ id: '523e4567-e89b-42d3-a456-426614174005', name: 'Various Artists' }] })],
    }
    const valid = catalog(options)
    await expect(valid.resolve()).resolves.toBe(targetUrl)
    expect(valid.calls.some((u) => u.searchParams.get('country') === 'us')).toBe(false)
    const other = track({ artists: [{ id: singerId, name: 'Other Singer' }] })
    await expect(catalog({ ...options, roster: [other] }).resolve()).resolves.toBeNull()
  })
  it('年単位の発売日は商品コードから元の盤に戻れた場合だけ認める', async () => {
    const options = { pages: 1, original: [album({ releaseDateFormat: 'year', releaseDate: '2020' })] }
    const valid = catalog(options)
    await expect(valid.resolve()).resolves.toBe(targetUrl)
    expect(valid.calls.filter((u) => u.pathname.endsWith('/album'))).toHaveLength(1)
    await expect(catalog({ ...options, reverse: [] }).resolve()).resolves.toBeNull()
    await expect(
      catalog({ ...options, reverse: [collection({ collectionId: 901 }), song({ collectionId: 901 })] }).resolve(),
    ).resolves.toBeNull()
  })

  it('特典映像は除外し、商品コードの逆引きが0件なら同一歌手の音源3曲以上の完全な一致を求める', async () => {
    const audio = [
      song(),
      song({ trackId: 124, trackName: 'Late Train', trackNumber: 2, trackTimeMillis: 180_000 }),
      song({ trackId: 125, trackName: 'City Lights', trackNumber: 3, trackTimeMillis: 220_000 }),
    ]
    const video = song({ trackId: 126, trackName: 'Neon Signs (Music Video)', trackNumber: 4, kind: 'music-video' })
    const roster = [
      track(),
      track({
        id: '223e4567-e89b-42d3-a456-426614174002',
        trackTitle: 'Late Train',
        durationMs: 180_000,
        isrc: 'JPABC2012346',
        href: 'https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAAA',
      }),
      track({
        id: '423e4567-e89b-42d3-a456-426614174004',
        trackTitle: 'City Lights',
        durationMs: 220_000,
        isrc: 'JPABC2012347',
        href: 'https://open.spotify.com/track/BBBBBBBBBBBBBBBBBBBBBB',
      }),
    ]
    const root = collection({ trackCount: 4 })
    const options = { jp: [root, ...audio, video], reverse: [], original: [album({ totalTracks: 3 })], roster }
    const verified = catalog(options)
    await expect(verified.resolve()).resolves.toBe(targetUrl)
    expect(verified.calls.some((u) => u.searchParams.get('country') === 'us')).toBe(false)
    await expect(catalog({ ...options, reverse: [collection({ collectionId: 901 })] }).resolve()).resolves.toBeNull()
    await expect(
      catalog({ ...options, jp: [root, ...audio, { ...video, kind: 'unknown' }] }).resolve(),
    ).resolves.toBeNull()
    await expect(
      catalog({ ...options, roster: [roster[0], { ...roster[1], trackTitle: 'Other' }, roster[2]] }).resolve(),
    ).resolves.toBeNull()
    const small = catalog({
      jp: [collection({ trackCount: 3 }), ...audio.slice(0, 2), video],
      reverse: [],
      original: [album({ totalTracks: 2 })],
      roster: roster.slice(0, 2),
    })
    await expect(small.resolve()).resolves.toBeNull()
  })
})

describe('Spotify edition verification from Strumlist', () => {
  const appleUrl = 'https://music.apple.com/jp/album/collection/900?i=123'
  const targetSpotifyId = '123e4567-e89b-42d3-a456-426614174000'
  const competingSpotifyId = '623e4567-e89b-42d3-a456-426614174005'
  const artistId = '223e4567-e89b-42d3-a456-426614174001'
  const spotifyUrl = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
  const upc = '123456789012'
  const songs = Array.from({ length: 17 }, (_, index) => ({
    wrapperType: 'track',
    kind: 'song',
    trackId: 123 + index,
    artistId: 456,
    artistName: index === 0 ? 'Singer' : `Artist ${index}`,
    trackName: index === 0 ? 'Neon Signs' : `Song ${index + 1}`,
    collectionId: 900,
    collectionName: 'Various Artists Collection',
    trackTimeMillis: 200000 + index * 1000,
    trackNumber: index + 1,
    discNumber: 1,
  }))
  const collection = {
    wrapperType: 'collection',
    collectionId: 900,
    artistId: 999,
    artistName: 'Various Artists',
    collectionName: 'Various Artists Collection',
    trackCount: 17,
    releaseDate: '2020-01-02',
  }
  const reccoAlbum = {
    id: '323e4567-e89b-42d3-a456-426614174003',
    name: 'Various Artists Collection',
    artists: [{ id: '423e4567-e89b-42d3-a456-426614174004', name: 'Various Artists' }],
    totalTracks: 17,
    availableCountries: 'JP',
    releaseDateFormat: 'year',
    releaseDate: '2020',
    upc,
  }
  const roster = songs.map((song, index) => ({
    id: index === 0 ? targetSpotifyId : `523e4567-e89b-42d3-a456-${String(index).padStart(12, '0')}`,
    reccoAlbumId: reccoAlbum.id,
    trackTitle: song.trackName,
    artists: [{ id: artistId, name: song.artistName }],
    durationMs: song.trackTimeMillis,
    isrc: index === 0 ? 'JPABC2012345' : `JPABC20${String(index).padStart(5, '0')}`,
    href: index === 0 ? spotifyUrl : `https://open.spotify.com/track/${String(index).padStart(22, 'A')}`,
    availableCountries: 'JP',
  }))
  function spacingVariantFetcher() {
    const calls: URL[] = []
    const song = {
      wrapperType: 'track',
      kind: 'song',
      trackId: 123,
      artistId: 456,
      collectionId: 900,
      trackName: 'King Gnu',
      artistName: 'King Gnu',
      collectionName: 'King Gnu',
      trackTimeMillis: 200000,
      trackNumber: 1,
      discNumber: 1,
    }
    const collectionRow = {
      wrapperType: 'collection',
      collectionId: 900,
      artistId: 456,
      artistName: 'King Gnu',
      collectionName: 'King Gnu',
      trackCount: 1,
      releaseDate: '2020-01-02',
    }
    const spotifyAlbum = {
      id: '823e4567-e89b-42d3-a456-426614174007',
      name: 'King Gnu',
      artists: [{ id: artistId, name: 'King Gnu' }],
      totalTracks: 1,
      availableCountries: 'JP',
      releaseDateFormat: 'day',
      releaseDate: '2020-01-02',
    }
    const fetcher: typeof fetch = async (request) => {
      const url = new URL(String(request))
      calls.push(url)
      if (url.hostname === 'itunes.apple.com')
        return Response.json({ results: url.searchParams.get('country') === 'us' ? [song] : [collectionRow, song] })
      if (url.pathname.endsWith('/track/search'))
        return Response.json({
          totalPages: 1,
          content: [
            {
              id: targetSpotifyId,
              trackTitle: 'King Gnu',
              artists: [{ id: artistId, name: 'King Gnu' }],
              durationMs: 200000,
              isrc: 'JPABC2012345',
              href: spotifyUrl,
              availableCountries: 'JP',
            },
          ],
        })
      if (url.pathname.endsWith(`/track/${targetSpotifyId}/album`))
        return Response.json({ totalPages: 1, content: [spotifyAlbum] })
      return new Response(null, { status: 404 })
    }
    return { fetcher, calls }
  }
  function fetcherFor(
    otherTitle = 'Song 17',
    appleOtherTitle = 'Song 17',
    spotifyTargetTitle = 'Neon Signs',
    competingAlbums: 'one' | 'both' | null = null,
  ) {
    const calls: URL[] = []
    const fetcher: typeof fetch = async (request) => {
      const url = new URL(String(request))
      calls.push(url)
      if (url.hostname === 'itunes.apple.com')
        return Response.json({
          results: [
            collection,
            ...songs.map((song, index) => (index === 16 ? { ...song, trackName: appleOtherTitle } : song)),
          ],
        })
      if (url.pathname.endsWith('/track/search')) {
        const first = {
          id: targetSpotifyId,
          trackTitle: spotifyTargetTitle,
          artists: [{ id: artistId, name: 'Singer' }],
          durationMs: 200000,
          isrc: 'JPABC2012345',
          href: spotifyUrl,
          availableCountries: 'JP',
        }
        const second = {
          ...first,
          id: competingSpotifyId,
          isrc: 'USABC2012345',
          href: 'https://open.spotify.com/track/ZZZZZZZZZZZZZZZZZZZZZZ',
        }
        return Response.json({ totalPages: 1, content: competingAlbums ? [first, second] : [first] })
      }
      if (url.pathname.endsWith(`/track/${targetSpotifyId}/album`))
        return Response.json({ totalPages: 1, content: [reccoAlbum] })
      if (url.pathname.endsWith(`/track/${competingSpotifyId}/album`))
        return Response.json({
          totalPages: 1,
          content: [
            competingAlbums === 'both'
              ? reccoAlbum
              : { ...reccoAlbum, id: '723e4567-e89b-42d3-a456-426614174006', name: 'Unrelated Compilation' },
          ],
        })
      if (url.pathname.endsWith(`/album/${reccoAlbum.id}/track`)) {
        const items = roster.map((item) => ({ ...item }))
        const item = items[16]
        if (item) item.trackTitle = otherTitle
        return Response.json({ totalPages: 1, content: items })
      }
      return new Response(null, { status: 404 })
    }
    return { fetcher, calls }
  }
  describe('Spotify edition registration', () => {
    it.each([resolveSpotifyTrack, resolveSpotifyForRegistration])(
      'accepts input spacing and case differences only after Apple ID confirmation',
      async (resolve) => {
        const { fetcher } = spacingVariantFetcher()
        await expect(
          resolve({ title: 'kingGnu', artist: 'KINGGNU', appleMusicUrl: appleUrl }, undefined, fetcher),
        ).resolves.toBe(spotifyUrl)
      },
    )
    it.each(['', ' \t '])('does not equate empty display names', (blank) => {
      expect(sameAppleDisplayMetadata(blank, blank)).toBe(false)
    })
    it.each([
      ['ハンバートハンバート', 'ハンバート ハンバート'],
      ['kingGnu', 'King Gnu'],
      ['3markets [ ]', '3markets[ ]'],
      ['Ｋｉｎｇ　Ｇｎｕ', 'King Gnu'],
    ])('matches selected Apple display names across space, width, and case changes: %s / %s', (left, right) => {
      expect(sameAppleDisplayMetadata(left, right)).toBe(true)
    })
    it.each([
      ['King Gnu!', 'King Gnu'],
      ['King Gnu (Remaster)', 'King Gnu'],
      ['King Gnu feat. Guest', 'King Gnu'],
      ['King Gnu', 'King Gnu Band'],
    ])('keeps symbols, versions, features, and word changes distinct: %s / %s', (left, right) => {
      expect(sameAppleDisplayMetadata(left, right)).toBe(false)
    })
    it('rejects an invalid Apple URL before click or registration lookup', async () => {
      for (const resolve of [resolveSpotifyTrack, resolveSpotifyForRegistration]) {
        const { fetcher, calls } = spacingVariantFetcher()
        await expect(
          resolve(
            {
              title: 'kingGnu',
              artist: 'KINGGNU',
              appleMusicUrl: 'https://music.apple.com.attacker.test/jp/album/king-gnu/900?i=123',
            },
            undefined,
            fetcher,
          ),
        ).resolves.toBeNull()
        expect(calls).toHaveLength(0)
      }
    })
    it('confirms a year-only compilation by matching all 17 tracks to its Apple UPC', async () => {
      const { fetcher, calls } = fetcherFor()
      await expect(
        resolveSpotifyForRegistration(
          { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl },
          undefined,
          fetcher,
        ),
      ).resolves.toBe(spotifyUrl)
      expect(
        calls.filter((url) => url.pathname.endsWith('/album/323e4567-e89b-42d3-a456-426614174003/track')),
      ).toHaveLength(1)
      expect(calls.some((url) => url.searchParams.get('upc') === upc)).toBe(true)
    })
    it('uses the matching UPC and complete roster when only one competing recording points to the Apple edition', async () => {
      const { fetcher, calls } = fetcherFor('Song 17', 'Song 17', 'Neon Signs', 'one')
      await expect(
        resolveSpotifyForRegistration(
          { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl },
          undefined,
          fetcher,
        ),
      ).resolves.toBe(spotifyUrl)
      expect(calls.some((url) => url.searchParams.get('upc') === upc)).toBe(true)
      expect(calls.some((url) => url.pathname.endsWith(`/album/${reccoAlbum.id}/track`))).toBe(true)
    })
    it('rejects competing recordings when both claim the same Apple edition', async () => {
      const { fetcher, calls } = fetcherFor('Song 17', 'Song 17', 'Neon Signs', 'both')
      await expect(
        resolveSpotifyForRegistration(
          { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
      expect(calls.some((url) => url.searchParams.has('upc'))).toBe(false)
    })
    it('rejects an edition when even one side-track title differs', async () => {
      const { fetcher } = fetcherFor('Unverified bonus')
      await expect(
        resolveSpotifyForRegistration(
          { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
    })
    it.each([
      ['Heaven - For The Disc', 'Heaven (For The Disc)'],
      ['Dopamine! (BPM103)', 'Dopamine! - BPM103'],
    ])('accepts equivalent side-track edition separators: %s / %s', async (spotifyTitle, appleTitle) => {
      const { fetcher } = fetcherFor(spotifyTitle, appleTitle)
      await expect(
        resolveSpotifyForRegistration(
          { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl },
          undefined,
          fetcher,
        ),
      ).resolves.toBe(spotifyUrl)
    })
    it('rejects a different edition of the target track', async () => {
      const { fetcher } = fetcherFor('Song 17', 'Song 17', 'Neon Signs (Live)')
      await expect(
        resolveSpotifyForRegistration(
          { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
    })
    it.each([
      ['Heaven - For The Disc', 'Heaven (For The Album)'],
      ['Heaven', 'Heaven (For The Disc)'],
      ['Heaven (For The Disc)', 'Heaven'],
      ['Heaven-For The Disc', 'Heaven (For The Disc)'],
      ['Heaven (For The Disc', 'Heaven - For The Disc'],
    ])('rejects different or missing side-track editions: %s / %s', async (spotifyTitle, appleTitle) => {
      const { fetcher } = fetcherFor(spotifyTitle, appleTitle)
      await expect(
        resolveSpotifyForRegistration(
          { title: 'Neon Signs', artist: 'Singer', appleMusicUrl: appleUrl },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
    })
    it.each(['fetch', 'body', 'server'] as const)(
      'uses only the Japanese recording after a US %s failure',
      async (failure) => {
        const calls: URL[] = []
        const fetcher: typeof fetch = async (request) => {
          const url = new URL(String(request))
          calls.push(url)
          if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'jp') {
            return Response.json({
              results: [
                {
                  wrapperType: 'collection',
                  collectionId: 800,
                  artistId: 456,
                  collectionName: 'Night Drive',
                  trackCount: 1,
                  releaseDate: '2020-01-02',
                },
                {
                  wrapperType: 'track',
                  trackId: 123,
                  artistId: 456,
                  collectionId: 800,
                  collectionName: 'Night Drive',
                  trackName: 'Neon Signs',
                  artistName: 'Singer',
                  trackTimeMillis: 200000,
                },
              ],
            })
          }
          if (url.hostname === 'itunes.apple.com') {
            if (failure === 'fetch') throw new TypeError('connection reset')
            if (failure === 'server') return new Response(null, { status: 503 })
            const response = Response.json({ results: [] })
            Object.defineProperty(response, 'json', {
              value: async () => {
                throw new TypeError('connection reset')
              },
            })
            return response
          }
          if (url.pathname.endsWith('/track/search'))
            return Response.json({
              totalPages: 1,
              content: [
                {
                  id: targetSpotifyId,
                  trackTitle: 'Neon Signs',
                  artists: [{ id: artistId, name: 'Singer' }],
                  durationMs: 200000,
                  isrc: 'JPABC2012345',
                  href: spotifyUrl,
                  availableCountries: 'JP',
                },
              ],
            })
          if (url.pathname.endsWith(`/track/${targetSpotifyId}/album`))
            return Response.json({
              content: [
                {
                  id: reccoAlbum.id,
                  name: 'Night Drive',
                  artists: [{ id: artistId, name: 'Singer' }],
                  totalTracks: 1,
                  availableCountries: 'JP',
                  releaseDateFormat: 'day',
                  releaseDate: '2020-01-02',
                },
              ],
            })
          return new Response(null, { status: 404 })
        }
        await expect(
          resolveSpotifyForRegistration(
            {
              title: 'Neon Signs',
              artist: 'Singer',
              appleMusicUrl: 'https://music.apple.com/jp/album/night-drive/800?i=123',
            },
            undefined,
            fetcher,
          ),
        ).resolves.toBe(spotifyUrl)
        expect(calls.some((url) => url.searchParams.has('upc'))).toBe(false)
      },
    )
    it.each([403, 429] as const)('stops on a US %i response', async (status) => {
      const calls: URL[] = []
      const fetcher: typeof fetch = async (request) => {
        const url = new URL(String(request))
        calls.push(url)
        if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'jp') {
          return Response.json({
            results: [
              {
                wrapperType: 'collection',
                collectionId: 800,
                artistId: 456,
                collectionName: 'Night Drive',
                trackCount: 1,
                releaseDate: '2020-01-02',
              },
              {
                wrapperType: 'track',
                trackId: 123,
                artistId: 456,
                collectionId: 800,
                collectionName: 'Night Drive',
                trackName: 'Neon Signs',
                artistName: 'Singer',
                trackTimeMillis: 200000,
              },
            ],
          })
        }
        if (url.hostname === 'itunes.apple.com') return new Response(null, { status })
        return new Response(null, { status: 404 })
      }
      await expect(
        resolveSpotifyTrack(
          {
            title: 'Neon Signs',
            artist: 'Singer',
            appleMusicUrl: 'https://music.apple.com/jp/album/night-drive/800?i=123',
          },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
      expect(calls.some((url) => url.hostname === 'api.reccobeats.com')).toBe(false)
    })
    it('stops on malformed US JSON', async () => {
      const calls: URL[] = []
      const fetcher: typeof fetch = async (request) => {
        const url = new URL(String(request))
        calls.push(url)
        if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'jp') {
          return Response.json({
            results: [
              {
                wrapperType: 'collection',
                collectionId: 800,
                artistId: 456,
                collectionName: 'Night Drive',
                trackCount: 1,
                releaseDate: '2020-01-02',
              },
              {
                wrapperType: 'track',
                trackId: 123,
                artistId: 456,
                collectionId: 800,
                collectionName: 'Night Drive',
                trackName: 'Neon Signs',
                artistName: 'Singer',
                trackTimeMillis: 200000,
              },
            ],
          })
        }
        if (url.hostname === 'itunes.apple.com') return new Response('{broken', { status: 200 })
        return new Response(null, { status: 404 })
      }
      await expect(
        resolveSpotifyTrack(
          {
            title: 'Neon Signs',
            artist: 'Singer',
            appleMusicUrl: 'https://music.apple.com/jp/album/night-drive/800?i=123',
          },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
      expect(calls.some((url) => url.hostname === 'api.reccobeats.com')).toBe(false)
    })
    it.each(['empty', 'wrong album name', 'wrong video row'] as const)(
      'distinguishes a video UPC no-match from a %s reverse catalog',
      async (reverseMode) => {
        const videoSongs = Array.from({ length: 3 }, (_, index) => ({
          wrapperType: 'track',
          kind: 'song',
          trackId: 123 + index,
          artistId: 456,
          artistName: 'Singer',
          trackName: index === 0 ? 'Neon Signs' : `Song ${index + 1}`,
          collectionId: 800,
          collectionName: 'Night Drive',
          trackTimeMillis: 200000 + index * 1000,
          trackNumber: index + 1,
          discNumber: 1,
        }))
        const video = {
          wrapperType: 'track',
          kind: 'music-video',
          trackId: 900,
          collectionId: 800,
          trackName: 'Neon Signs Video',
          trackNumber: 4,
          discNumber: 1,
        }
        const jpCollection = {
          wrapperType: 'collection',
          collectionId: 800,
          artistId: 456,
          artistName: 'Singer',
          collectionName: 'Night Drive',
          trackCount: 4,
          releaseDate: '2020-01-02',
        }
        const albumId = '623e4567-e89b-42d3-a456-426614174005'
        const album = {
          id: albumId,
          name: 'Night Drive',
          artists: [{ id: artistId, name: 'Singer' }],
          totalTracks: 3,
          availableCountries: 'JP',
          releaseDateFormat: 'day',
          releaseDate: '2020-01-02',
          upc,
        }
        const trackRows = videoSongs.map((song, index) => ({
          id: index === 0 ? targetSpotifyId : `723e4567-e89b-42d3-a456-${String(index).padStart(12, '0')}`,
          reccoAlbumId: albumId,
          trackTitle: song.trackName,
          artists: [{ id: artistId, name: 'Singer' }],
          durationMs: song.trackTimeMillis,
          isrc: index === 0 ? 'JPABC2012345' : `JPABC20${String(index).padStart(5, '0')}`,
          href: index === 0 ? spotifyUrl : `https://open.spotify.com/track/${String(index).padStart(22, 'B')}`,
          availableCountries: 'JP',
        }))
        const reverse =
          reverseMode === 'empty'
            ? []
            : [
                {
                  ...jpCollection,
                  ...(reverseMode === 'wrong album name' ? { collectionName: 'Different Album' } : {}),
                },
                ...videoSongs,
                ...(reverseMode === 'wrong video row' ? [{ ...video, trackName: 'Different Video' }] : [video]),
              ]
        const calls: URL[] = []
        const fetcher: typeof fetch = async (request) => {
          const url = new URL(String(request))
          calls.push(url)
          if (url.hostname === 'itunes.apple.com' && url.searchParams.has('upc'))
            return Response.json({ results: reverse })
          if (url.hostname === 'itunes.apple.com')
            return Response.json({ results: [jpCollection, ...videoSongs, video] })
          if (url.pathname.endsWith('/track/search')) return Response.json({ totalPages: 1, content: [trackRows[0]] })
          if (url.pathname.endsWith(`/track/${targetSpotifyId}/album`))
            return Response.json({ totalPages: 1, content: [album] })
          if (url.pathname.endsWith(`/album/${albumId}/track`))
            return Response.json({ totalPages: 1, content: trackRows })
          return new Response(null, { status: 404 })
        }
        const result = await resolveSpotifyForRegistration(
          {
            title: 'Neon Signs',
            artist: 'Singer',
            appleMusicUrl: 'https://music.apple.com/jp/album/night-drive/800?i=123',
          },
          undefined,
          fetcher,
        )
        expect(result).toBe(reverseMode === 'empty' ? spotifyUrl : null)
        if (reverseMode !== 'empty')
          expect(calls.some((url) => url.pathname.endsWith(`/album/${albumId}/track`))).toBe(false)
      },
    )
  })
})
