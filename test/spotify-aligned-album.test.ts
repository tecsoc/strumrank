import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing fixture data')
  return value
}

const uuid = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`
const link = (n: number) => `https://open.spotify.com/track/${String(n).padStart(22, 'A')}`
const artist = { id: uuid(90), name: 'Singer', href: 'https://open.spotify.com/artist/1234567890123456789012' }
type Mode = 'short' | 'reading'
type Bad =
  | 'country'
  | 'guest'
  | 'version'
  | 'duration'
  | 'isrc'
  | 'tie'
  | 'duplicate'
  | 'href'
  | 'date'
  | 'upc'
  | 'pages'
  | 'target'
  | 'empty'
function fixture(mode: Mode, bad?: Bad) {
  const calls: URL[] = []
  const input = { title: '第一曲', artist: '歌手', appleMusicUrl: 'https://music.apple.com/jp/album/record/800?i=123' }
  const albumName = mode === 'short' ? '洗脳' : 'BEST FLOWER (ベスト フラワー)'
  const titles = ['第一曲', '青〜空', '花・歌', '第四曲', '第五曲', '第六曲', '第七曲', '第八曲', '第九曲', '第十曲']
  const songs = titles.map((trackName, i) => ({
    wrapperType: 'track',
    kind: 'song',
    trackId: 123 + i,
    artistId: 42,
    artistName: '歌手',
    collectionId: 800,
    collectionName: albumName,
    trackName,
    trackTimeMillis: 200000 + i * 10000,
    trackNumber: i + 1,
    discNumber: 1,
  }))
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: '歌手',
    collectionName: albumName,
    trackCount: 10,
    releaseDate: '2023-03-08',
  }
  const album = {
    id: uuid(80),
    name: mode === 'short' ? albumName : 'BEST FLOWER～TRASH YEARS～',
    artists: [artist],
    totalTracks: 10,
    availableCountries: 'JP',
    releaseDateFormat: 'day',
    releaseDate: bad === 'date' ? '2023-03-09' : '2023-03-08',
    upc: '4562129050190',
  }
  const candidate = {
    id: uuid(1),
    href: link(1),
    trackTitle: input.title,
    artists: [artist],
    durationMs: 200100,
    isrc: 'JPABC2012345',
    availableCountries: 'JP',
    reccoAlbumId: album.id,
  }
  const second = {
    ...candidate,
    id: uuid(11),
    href: link(11),
    durationMs: mode === 'reading' || bad === 'tie' ? 200100 : 200300,
    isrc: bad === 'isrc' ? 'JPABC2012346' : candidate.isrc,
    artists:
      bad === 'href' ? [{ ...artist, href: 'https://open.spotify.com/artist/AAAAAAAAAAAAAAAAAAAAAA' }] : [artist],
  }
  const roster = songs.map((song, i) => ({
    ...candidate,
    id: i === 0 ? uuid(1) : uuid(i + 1),
    href: i === 0 ? link(1) : link(i + 1),
    trackTitle: i === 1 ? '青~空' : i === 2 ? '花 歌' : song.trackName,
    durationMs: i === 0 ? 200100 : song.trackTimeMillis + (bad === 'duration' && i === 1 ? 4001 : 0),
    isrc: i ? `JPABC20${String(i).padStart(5, '0')}` : candidate.isrc,
    availableCountries: bad === 'country' && i === 1 ? 'US' : 'JP',
    artists: bad === 'guest' && i === 1 ? [artist, { id: uuid(91), name: 'Guest' }] : [artist],
  }))
  if (bad === 'version') required(roster[1]).trackTitle += ' (Live)'
  if (bad === 'duplicate') required(roster[1]).id = required(roster[0]).id
  if (bad === 'target') required(roster[0]).href = link(20)
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us')
        return Response.json({ results: [{ ...songs[0], artistName: 'Singer' }] })
      if (url.searchParams.has('upc'))
        return Response.json({
          results:
            bad === 'upc'
              ? [{ ...collection, collectionId: 900 }, ...songs]
              : bad === 'empty' || mode === 'short'
                ? []
                : [collection, ...songs],
        })
      return Response.json({ results: [collection, ...songs] })
    }
    if (url.pathname.endsWith('/track/search'))
      return Response.json({ totalPages: bad === 'pages' ? 2 : 1, content: [candidate, second] })
    if (url.pathname.endsWith(`/track/${candidate.id}/album`)) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname.endsWith('/album/search')) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname.endsWith(`/album/${album.id}/track`)) return Response.json({ totalPages: 1, content: roster })
    return new Response(null, { status: 404 })
  }
  return { input, calls, fetcher }
}
describe('aligned long album proof', () => {
  it.each([
    [21139, 'JPABC2012346', true],
    [21139, 'JPABC2012345', false],
    [6000, 'JPABC2012346', false],
    [9999, 'JPABC2012346', false],
  ] as const)('separates a distant recording only with a different ISRC (%i)', async (delta, isrc, accepted) => {
    const f = fixture('short')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      if (!new URL(String(request)).pathname.endsWith('/track/search')) return response
      const data = (await response.json()) as { content: Record<string, unknown>[] }
      return Response.json({
        ...data,
        content: [
          ...data.content,
          { ...data.content[0], id: uuid(19), href: link(19), durationMs: 200000 + delta, isrc },
        ],
      })
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(accepted ? link(1) : null)
  })
  it.each([true, false])('requires the same full candidate set after an artist-filtered search (%s)', async (same) => {
    const f = fixture('reading')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      const url = new URL(String(request))
      if (!url.pathname.endsWith('/track/search')) return response
      const data = (await response.json()) as { content: Record<string, unknown>[] }
      if (!url.searchParams.has('artist')) return Response.json({ ...data, totalPages: 2 })
      return Response.json({
        ...data,
        totalPages: 1,
        content: same ? data.content : [data.content[0], { ...data.content[1], id: uuid(12), href: link(12) }],
      })
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(same ? link(1) : null)
    expect(
      f.calls.filter((url) => url.pathname.endsWith('/track/search')).map((url) => url.searchParams.get('artist')),
    ).toEqual([null, 'Singer'])
  })
  it.each([
    [2000, true],
    [2001, false],
  ] as const)('checks the 2 percent side-track limit at %i ms', async (delta, accepted) => {
    const f = fixture('short')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      const url = new URL(String(request))
      if (url.hostname === 'itunes.apple.com' && !url.searchParams.has('upc')) {
        const data = (await response.json()) as { results: Record<string, unknown>[] }
        return Response.json({
          results: data.results.map((row) => (row.trackId === 124 ? { ...row, trackTimeMillis: 100000 } : row)),
        })
      }
      if (url.pathname.endsWith('/track')) {
        const data = (await response.json()) as { content: Record<string, unknown>[] }
        return Response.json({
          ...data,
          content: data.content.map((row, i) => (i === 1 ? { ...row, durationMs: 100000 + delta } : row)),
        })
      }
      return response
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(accepted ? link(1) : null)
  })
  it.each(['short', 'reading'] as const)('verifies a %s album', async (mode) => {
    const f = fixture(mode)
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBe(link(1))
    expect(f.calls.length).toBeLessThanOrEqual(7)
    if (mode === 'reading')
      expect(f.calls.find((u) => u.pathname.endsWith('/album/search'))?.searchParams.get('searchText')).toBe(
        'BEST FLOWER',
      )
    await expect(
      resolveSpotifyTrack(f.input, undefined, async (request, init) => f.fetcher(request, init)),
    ).resolves.toBeNull()
  })
  it.each([
    'country',
    'guest',
    'version',
    'duration',
    'isrc',
    'tie',
    'duplicate',
    'href',
    'date',
    'upc',
    'pages',
    'target',
  ] as const)('rejects short release with %s mismatch', async (bad) => {
    const f = fixture('short', bad)
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
  })
  it('rejects an unconfirmed reading album even when its roster matches', async () => {
    const f = fixture('reading', 'empty')
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
  })
})
