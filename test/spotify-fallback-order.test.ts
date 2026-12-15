import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration } from '../src/shared/spotify-resolver'

const uuid = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`
const link = (n: number) => `https://open.spotify.com/track/${String(n).padStart(22, 'A')}`
const href = 'https://open.spotify.com/artist/1234567890123456789012'
type Mode = 'localized' | 'aligned'
function fixture(
  mode: Mode,
  english: 'valid' | 'empty' | 'conflict' | 'contradiction' | 'otherRecording' | 'exactOtherRecording',
) {
  const calls: URL[] = []
  const input = { title: '第一曲', artist: '歌手', appleMusicUrl: 'https://music.apple.com/jp/album/record/800?i=123' }
  const songs = Array.from({ length: 10 }, (_, i) => ({
    wrapperType: 'track',
    kind: 'song',
    trackId: 123 + i,
    artistId: 42,
    artistName: '歌手',
    collectionId: 800,
    collectionName: '洗脳',
    trackName: i ? `曲番号${i}` : input.title,
    trackTimeMillis: 200000 + i * 10000,
    trackNumber: i + 1,
    discNumber: 1,
  }))
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: '歌手',
    collectionName: '洗脳',
    trackCount: 10,
    releaseDate: '2023-03-08',
  }
  const artist = { id: uuid(90), name: mode === 'localized' ? 'Singer' : '歌手', href }
  const normalArtist = { ...artist, id: uuid(91), name: '歌手' }
  const album = {
    id: uuid(80),
    name: '洗脳',
    artists: [artist],
    totalTracks: 10,
    availableCountries: 'JP',
    releaseDateFormat: 'day',
    releaseDate: '2023-03-08',
    upc: '4562129050190',
  }
  const local = {
    id: uuid(1),
    href: link(1),
    trackTitle: input.title,
    artists: [artist],
    durationMs: mode === 'aligned' ? 200100 : 200000,
    isrc: 'JPABC2012345',
    availableCountries: 'JP',
    reccoAlbumId: album.id,
  }
  const second = { ...local, id: uuid(2), href: link(2), durationMs: 200300 }
  const normal = {
    ...local,
    id: uuid(3),
    href: link(3),
    trackTitle: 'First Song',
    artists: [normalArtist],
    durationMs: 200000,
  }
  const roster = songs.map((song, i) => ({
    ...local,
    id: i ? uuid(i + 10) : local.id,
    href: i ? link(i + 10) : local.href,
    trackTitle: song.trackName,
    durationMs: i ? song.trackTimeMillis : local.durationMs,
    isrc: i ? `JPABC20${String(i).padStart(5, '0')}` : local.isrc,
  }))
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us')
        return Response.json({ results: [{ ...songs[0], trackName: 'First Song' }] })
      if (url.searchParams.has('upc')) return Response.json({ results: [collection, ...songs] })
      return Response.json({ results: [collection, ...songs] })
    }
    if (url.pathname.endsWith('/track/search')) {
      if (url.searchParams.get('searchText') === input.title)
        return Response.json({ totalPages: 1, content: mode === 'aligned' ? [local, second] : [local] })
      return Response.json({
        totalPages: 1,
        content:
          english === 'empty'
            ? []
            : english === 'exactOtherRecording'
              ? [{ ...normal, durationMs: 200000, isrc: 'JPABC2012346' }]
              : english === 'otherRecording'
                ? [{ ...normal, durationMs: 201000, isrc: 'JPABC2012346' }]
                : english === 'contradiction'
                  ? [{ ...normal, id: local.id, href: local.href, isrc: 'JPABC2012346' }]
                  : english === 'conflict'
                    ? [normal, { ...normal, id: uuid(4), href: link(4), isrc: 'JPABC2012346' }]
                    : [normal],
      })
    }
    if (url.pathname.endsWith(`/track/${english === 'contradiction' ? local.id : normal.id}/album`))
      return Response.json({ totalPages: 1, content: [{ ...album, artists: [normalArtist] }] })
    if (url.pathname.endsWith(`/track/${local.id}/album`)) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname.endsWith(`/album/${album.id}/track`)) return Response.json({ totalPages: 1, content: roster })
    return new Response(null, { status: 404 })
  }
  return { input, fetcher, calls }
}
describe('supplementary release search order', () => {
  it.each(['localized', 'aligned'] as const)("prefers the official title's ordinary result for %s", async (mode) => {
    const f = fixture(mode, 'valid')
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBe(link(3))
    expect(
      f.calls.filter((url) => url.pathname.endsWith('/track/search')).map((url) => url.searchParams.get('searchText')),
    ).toEqual(['第一曲', 'First Song'])
    expect(f.calls.length).toBeLessThanOrEqual(7)
  })
  it.each(['localized', 'aligned'] as const)(
    'uses the retained %s proof when the official title has no result',
    async (mode) => {
      const f = fixture(mode, 'empty')
      await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBe(link(1))
      expect(f.calls.length).toBeLessThanOrEqual(7)
    },
  )
  it.each(['localized', 'aligned'] as const)('rejects conflicting ordinary recordings for %s', async (mode) => {
    const f = fixture(mode, 'conflict')
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
    expect(f.calls.some((url) => url.searchParams.has('upc'))).toBe(false)
  })
  it.each(['localized', 'aligned'] as const)('rejects reused IDs with contradictory metadata for %s', async (mode) => {
    const f = fixture(mode, 'contradiction')
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
  })
  it.each(['localized', 'aligned'] as const)(
    'rejects a conflicting alternate recording before fallback for %s',
    async (mode) => {
      const f = fixture(mode, 'otherRecording')
      await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
    },
  )
  it.each(['localized', 'aligned'] as const)(
    'rejects an equally timed different recording with a different ID and URL for %s',
    async (mode) => {
      const f = fixture(mode, 'exactOtherRecording')
      await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
      expect(f.calls.some((url) => url.searchParams.has('upc'))).toBe(false)
    },
  )
  it.each([false, true])('uses only a complete second artist search, paged=%s', async (paged) => {
    const f = fixture('localized', 'valid')
    const fetcher: typeof fetch = async (request, init) => {
      const url = new URL(String(request))
      const response = await f.fetcher(request, init)
      if (url.hostname === 'itunes.apple.com') {
        const data = (await response.json()) as { results: Record<string, unknown>[] }
        return Response.json({ results: data.results.map((row) => ({ ...row, artistName: 'Singer' })) })
      }
      if (url.pathname.endsWith('/track/search')) {
        if (!url.searchParams.has('artist')) return Response.json({ totalPages: 2, content: [] })
        const data = (await response.json()) as { content: Record<string, unknown>[] }
        return Response.json({ totalPages: paged ? 2 : 1, content: data.content })
      }
      return response
    }
    await expect(resolveSpotifyForRegistration({ ...f.input, artist: 'Singer' }, undefined, fetcher)).resolves.toBe(
      paged ? null : link(1),
    )
    const searches = f.calls.filter((url) => url.pathname.endsWith('/track/search'))
    expect(searches).toHaveLength(2)
    expect(searches[1]?.searchParams.get('artist')).toBe('Singer')
  })
})
