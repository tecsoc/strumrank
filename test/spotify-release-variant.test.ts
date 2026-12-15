import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing fixture data')
  return value
}

const uuid = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`
const link = (n: number) => `https://open.spotify.com/track/${String(n).padStart(22, 'A')}`
const artist = { id: uuid(90), name: 'Singer', href: 'https://open.spotify.com/artist/1234567890123456789012' }
type Mode = 'double' | 'off'
type Bad = 'date' | 'type' | 'upc' | 'credit' | 'duration' | 'percent' | 'target' | 'isrc' | 'country' | 'suffix'
function fixture(mode: Mode, bad?: Bad) {
  const calls: URL[] = []
  const input = { title: '第一曲', artist: '歌手', appleMusicUrl: 'https://music.apple.com/jp/album/record/800?i=123' }
  const main = mode === 'double' ? ['第一曲', '第二曲'] : ['第一曲', '第二曲', '第三曲 (歌:ユニット)']
  const titles =
    mode === 'double'
      ? main
      : [...main, '第一曲 (off vocal ver.)', '第二曲 (off vocal ver.)', '第三曲 (off vocal ver.)']
  const collectionName = mode === 'double' ? '第一曲<通常盤> - Single' : '第一曲<通常盤Type-A> - EP'
  const songs = titles.map((trackName, i) => ({
    wrapperType: 'track',
    kind: 'song',
    trackId: 123 + i,
    artistId: 42,
    artistName: '歌手',
    collectionId: 800,
    collectionName,
    trackName,
    trackTimeMillis: 200000 + i * 20000,
    trackNumber: i + 1,
    discNumber: 1,
  }))
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: '歌手',
    collectionName,
    trackCount: songs.length,
    releaseDate: '2023-03-08',
  }
  const album = {
    id: uuid(80),
    name: mode === 'double' ? '第一曲/第二曲' : `第一曲<${bad === 'type' ? 'Type-B' : 'Type-A'}>`,
    artists: [artist],
    availableCountries: 'JP',
    releaseDateFormat: 'day',
    releaseDate: bad === 'date' ? '2023-02-01' : mode === 'double' ? '2023-03-22' : '2023-03-08',
    totalTracks: main.length,
    upc: '123456789012',
  }
  const candidate = {
    id: uuid(1),
    href: link(1),
    trackTitle: '第一曲',
    artists: [artist],
    durationMs: mode === 'double' ? 198747 : 199000,
    isrc: 'JPABC2012345',
    availableCountries: 'JP',
    reccoAlbumId: album.id,
  }
  const search = [
    candidate,
    ...[2, 3].map((n) => ({
      ...candidate,
      id: uuid(n),
      href: link(n),
      isrc: bad === 'isrc' ? 'JPABC2012346' : candidate.isrc,
    })),
  ]
  const roster = main.map((name, i) => ({
    ...candidate,
    id: uuid(i + 1),
    href: link(i + 1),
    trackTitle: name.replace(' (歌:', '(歌:'),
    durationMs: i ? required(songs[i]).trackTimeMillis : candidate.durationMs,
    isrc: i ? `JPABC20${String(i).padStart(5, '0')}` : candidate.isrc,
    artists: bad === 'credit' && i === 1 ? [{ ...artist, href: 'https://example.com' }] : [artist],
    availableCountries: bad === 'country' && i === 1 ? 'US' : 'JP',
  }))
  if (bad === 'duration') required(roster[1]).durationMs += 4001
  if (bad === 'percent') required(roster[1]).durationMs += 3301
  if (bad === 'target') required(roster[0]).id = uuid(99)
  if (bad === 'suffix') required(roster[1]).trackTitle += ' (off vocal ver.)'
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us')
        return Response.json({ results: [{ ...songs[0], artistName: 'Singer' }] })
      if (url.searchParams.has('upc'))
        return Response.json({ results: mode === 'off' && bad !== 'upc' ? [] : [collection, ...songs] })
      return Response.json({ results: [collection, ...songs] })
    }
    if (url.pathname.endsWith('/track/search'))
      return Response.json({
        totalPages: mode === 'off' && !url.searchParams.has('artist') ? 8 : 1,
        content: mode === 'off' && url.searchParams.has('artist') ? search.slice(1) : search,
      })
    if (url.pathname.endsWith('/album/search')) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname.endsWith(`/album/${album.id}/track`)) return Response.json({ totalPages: 1, content: roster })
    return new Response(null, { status: 404 })
  }
  return { input, fetcher, calls }
}
describe('registration release variants', () => {
  it.each([
    [4000, true],
    [4001, false],
  ] as const)('caps side-track differences at 4000ms (%i)', async (delta, accepted) => {
    const f = fixture('off')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      const url = new URL(String(request))
      if (url.hostname === 'itunes.apple.com') {
        const data = (await response.json()) as { results: Record<string, unknown>[] }
        return Response.json({
          ...data,
          results: data.results.map((row) => (row.trackId === 124 ? { ...row, trackTimeMillis: 300000 } : row)),
        })
      }
      if (url.pathname.endsWith('/track')) {
        const data = (await response.json()) as { content: Record<string, unknown>[] }
        return Response.json({
          ...data,
          content: data.content.map((row, i) => (i === 1 ? { ...row, durationMs: 300000 + delta } : row)),
        })
      }
      return response
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(accepted ? link(1) : null)
  })
  it.each([
    ['第一曲 (<Type-A>) - EP', true],
    ['第一曲 （<Type-A>） - EP', true],
    ['第一曲 (<Type-A> - EP', false],
    ['第一曲 <Type-A>) - EP', false],
    ['第一曲 ((<Type-A>)) - EP', false],
    ['第一曲 (<Type-B>) - EP', false],
  ] as const)('checks paired type notation %s', async (name, accepted) => {
    const f = fixture('off')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      if (new URL(String(request)).hostname !== 'itunes.apple.com') return response
      const data = (await response.json()) as { results: Record<string, unknown>[] }
      return Response.json({ results: data.results.map((row) => ({ ...row, collectionName: name })) })
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(accepted ? link(1) : null)
  })
  it('accepts a bounded side-track duration difference and ignores only same-recording distant search results', async () => {
    const f = fixture('off')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      const url = new URL(String(request))
      if (!url.pathname.endsWith('/track/search') && !url.pathname.endsWith('/track')) return response
      const data = (await response.json()) as { content: Record<string, unknown>[] }
      if (url.pathname.endsWith('/track/search'))
        return Response.json({
          ...data,
          content: [...data.content, { ...data.content[0], id: uuid(15), href: link(15), durationMs: 202720 }],
        })
      return Response.json({
        ...data,
        content: data.content.map((row, i) => (i === 1 ? { ...row, durationMs: 216866 } : row)),
      })
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(link(1))
  })
  it('rejects a distant search result with a conflicting ISRC', async () => {
    const f = fixture('off')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      if (!new URL(String(request)).pathname.endsWith('/track/search')) return response
      const data = (await response.json()) as { content: Record<string, unknown>[] }
      return Response.json({
        ...data,
        content: [
          ...data.content,
          { ...data.content[0], id: uuid(15), href: link(15), durationMs: 202720, isrc: 'JPABC2012346' },
        ],
      })
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBeNull()
  })
  it('rejects an off-vocal release when the target appears only in the filtered search', async () => {
    const f = fixture('off')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      const url = new URL(String(request))
      if (!url.pathname.endsWith('/track/search')) return response
      const data = (await response.json()) as { content: { id: string }[] }
      return Response.json({
        ...data,
        content: url.searchParams.has('artist')
          ? [{ ...data.content[0], id: uuid(1), href: link(1) }, ...data.content]
          : data.content.filter((row) => row.id !== uuid(1)),
      })
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBeNull()
  })
  it.each(['double', 'off'] as const)('recovers the %s release', async (mode) => {
    const f = fixture(mode)
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBe(link(1))
    expect(f.calls.length).toBeLessThanOrEqual(7)
    await expect(resolveSpotifyTrack(f.input, undefined, f.fetcher)).resolves.toBeNull()
  })
  it.each([
    ['double', 'date'],
    ['double', 'isrc'],
    ['double', 'target'],
    ['double', 'country'],
    ['off', 'date'],
    ['off', 'type'],
    ['off', 'upc'],
    ['off', 'credit'],
    ['off', 'duration'],
    ['off', 'target'],
    ['off', 'isrc'],
    ['off', 'country'],
    ['off', 'suffix'],
    ['off', 'percent'],
  ] as const)('rejects %s with %s mismatch', async (mode, bad) => {
    const f = fixture(mode, bad)
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
  })
})
