import { describe, expect, it } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing fixture data')
  return value
}

const uuid = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`
const link = (n: number) => `https://open.spotify.com/track/${String(n).padStart(22, 'A')}`
const artist = { id: uuid(90), name: 'Singer', href: 'https://open.spotify.com/artist/1234567890123456789012' }
const upc = '123456789012'
type Mode = 'foreign' | 'reissues' | 'partial'
type Bad = 'isrc' | 'artist' | 'href' | 'duration' | 'country' | 'duplicate' | 'date' | 'upc' | 'version' | 'target'
function fixture(mode: Mode, bad?: Bad) {
  const calls: URL[] = []
  const input = {
    title: mode === 'foreign' ? '第一曲' : 'First Song',
    artist: 'Singer',
    appleMusicUrl: 'https://music.apple.com/jp/album/record/800?i=123',
  }
  const songs = [input.title, 'Second Song', 'Third Song'].map((trackName, i) => ({
    wrapperType: 'track',
    kind: 'song',
    trackId: 123 + i,
    artistId: 42,
    artistName: 'Singer',
    collectionId: 800,
    collectionName: 'Record',
    trackName,
    trackTimeMillis: 200000 + i * 20000,
    trackNumber: i + 1,
    discNumber: 1,
  }))
  const collection = {
    wrapperType: 'collection',
    collectionId: 800,
    artistId: 42,
    artistName: 'Singer',
    collectionName: 'Record',
    trackCount: 3,
    releaseDate: '2023-03-08',
  }
  const album = {
    id: uuid(80),
    name: 'Record',
    artists: [artist],
    totalTracks: 3,
    availableCountries: mode === 'foreign' ? 'GB' : 'US',
    releaseDateFormat: 'day',
    releaseDate: bad === 'date' ? '2023-03-09' : '2023-03-08',
    upc,
  }
  const target = {
    id: uuid(1),
    href: link(1),
    trackTitle: input.title,
    artists: [artist],
    durationMs: 200000,
    isrc: 'JPABC2012345',
    availableCountries: 'JP',
    reccoAlbumId: album.id,
  }
  const extra = {
    ...target,
    id: uuid(2),
    href: link(2),
    durationMs: mode === 'foreign' ? 200000 : 201677,
    availableCountries: mode === 'foreign' ? 'GB,US' : 'JP',
  }
  if (mode === 'foreign') target.durationMs = 199267
  if (mode === 'partial') extra.durationMs = 200000
  if (bad === 'isrc') extra.isrc = 'JPABC2012346'
  if (bad === 'artist') extra.artists = [{ ...artist, id: uuid(91) }]
  if (bad === 'href') extra.artists = [{ ...artist, href: 'https://example.com/artist/123' }]
  if (bad === 'duration') extra.durationMs = 202001
  if (bad === 'country') target.availableCountries = 'US'
  const search = [
    target,
    { ...extra, id: uuid(11), href: link(11) },
    ...(mode === 'partial' ? [{ ...extra, id: uuid(12), href: link(12) }] : []),
  ]
  const roster = songs.map((song, i) => ({
    ...target,
    id: uuid(i + 1),
    href: link(i + 1),
    trackTitle: song.trackName,
    durationMs: song.trackTimeMillis,
    isrc: i ? `JPABC20${String(i).padStart(5, '0')}` : target.isrc,
    availableCountries: mode === 'partial' && i === 2 ? 'US' : 'JP',
  }))
  if (bad === 'duplicate') roster[2] = { ...required(roster[1]) }
  if (bad === 'target') roster[0] = { ...required(roster[0]), href: link(8) }
  const best = {
    ...album,
    id: uuid(81),
    name: bad === 'version' ? 'Live Best' : 'Singer Best',
    availableCountries: 'JP',
    releaseDate: '2024-01-01',
  }
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.hostname === 'itunes.apple.com')
      return Response.json({ results: url.searchParams.has('upc') && bad === 'upc' ? [] : [collection, ...songs] })
    if (url.pathname.endsWith('/track/search'))
      return Response.json({
        totalPages: mode === 'foreign' && !url.searchParams.has('artist') ? 8 : 1,
        content: search,
      })
    if (url.pathname.endsWith('/album/search')) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname.endsWith(`/track/${uuid(11)}/album`)) return Response.json({ totalPages: 1, content: [album] })
    if (url.pathname.endsWith(`/track/${target.id}/album`))
      return Response.json({ totalPages: 1, content: mode === 'foreign' ? [best] : [album] })
    if (url.pathname.endsWith(`/album/${album.id}/track`)) return Response.json({ totalPages: 1, content: roster })
    return new Response(null, { status: 404 })
  }
  return { input, fetcher, calls }
}
describe('regional recording recovery', () => {
  it('prefers a successful original release over a timed retry on a paged search', async () => {
    const f = fixture('partial')
    const fetcher: typeof fetch = async (request, init) => {
      const url = new URL(String(request))
      const response = await f.fetcher(request, init)
      const data = (await response.json()) as {
        results?: Record<string, unknown>[]
        content?: Record<string, unknown>[]
        totalPages?: number
      }
      if (url.hostname === 'itunes.apple.com')
        return Response.json({
          ...data,
          results: required(data.results).map((row) => ({
            ...row,
            collectionName: '第一曲 ABC - Single',
            ...(row.trackName === 'First Song' ? { trackName: '第一曲 ABC' } : {}),
          })),
        })
      if (url.pathname.endsWith('/track/search'))
        return Response.json({
          totalPages: 2,
          content: [
            ...required(data.content).map((row) => ({ ...row, trackTitle: '第一曲 ABC' })),
            {
              ...required(required(data.content)[0]),
              trackTitle: '第一曲 ABC',
              id: uuid(14),
              href: link(14),
              durationMs: 200075,
            },
          ],
        })
      if (url.pathname.endsWith('/album/search'))
        return Response.json({
          ...data,
          content: required(data.content).map((row) => ({
            ...row,
            name: '第一曲 ABC - Single',
            availableCountries: 'JP',
          })),
        })
      if (url.pathname.endsWith('/track'))
        return Response.json({
          ...data,
          content: required(data.content).map((row) => ({
            ...row,
            availableCountries: 'JP',
            ...(row.trackTitle === 'First Song' ? { trackTitle: '第一曲 ABC' } : {}),
          })),
        })
      return Response.json(data)
    }
    await expect(resolveSpotifyForRegistration({ ...f.input, title: '第一曲 ABC' }, undefined, fetcher)).resolves.toBe(
      link(1),
    )
    const albumSearches = f.calls.filter((url) => url.pathname.endsWith('/album/search'))
    expect(albumSearches).toHaveLength(1)
    expect(albumSearches[0]?.searchParams.get('searchText')).toBe('第一曲 abc')
  })
  it.each([
    ['FR,US,XK', true],
    ['Z1,US', false],
    ['US,JP', false],
    ['US', false],
    ['', false],
  ] as const)('checks foreign availability %s', async (countries, accepted) => {
    const f = fixture('foreign')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      if (!new URL(String(request)).pathname.endsWith('/track/search')) return response
      const data = (await response.json()) as { content: { id: string }[] }
      return Response.json({
        ...data,
        content: data.content.map((row) => (row.id === uuid(11) ? { ...row, availableCountries: countries } : row)),
      })
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(accepted ? link(1) : null)
  })
  it('finishes the filtered regional search before trying a third alias search', async () => {
    const f = fixture('reissues')
    const fetcher: typeof fetch = async (request, init) => {
      const url = new URL(String(request))
      const response = await f.fetcher(request, init)
      const data = (await response.json()) as {
        results?: Record<string, unknown>[]
        content?: Record<string, unknown>[]
        totalPages?: number
      }
      if (url.hostname === 'itunes.apple.com') {
        if (url.searchParams.get('country') === 'us')
          return Response.json({ results: [{ ...required(required(data.results)[1]), trackName: 'English Title' }] })
        return Response.json({
          ...data,
          results: required(data.results).map((row) =>
            row.trackName === 'First Song' ? { ...row, trackName: '第一曲' } : row,
          ),
        })
      }
      if (url.pathname.endsWith('/track/search'))
        return Response.json({
          totalPages: url.searchParams.has('artist') ? 1 : 8,
          content: url.searchParams.has('artist')
            ? required(data.content).map((row) => ({ ...row, trackTitle: '第一曲' }))
            : [],
        })
      if (url.pathname.endsWith('/track'))
        return Response.json({
          ...data,
          content: required(data.content).map((row) =>
            row.trackTitle === 'First Song' ? { ...row, trackTitle: '第一曲' } : row,
          ),
        })
      return Response.json(data)
    }
    await expect(resolveSpotifyForRegistration({ ...f.input, title: '第一曲' }, undefined, fetcher)).resolves.toBe(
      link(1),
    )
    expect(f.calls.filter((url) => url.pathname.endsWith('/track/search'))).toHaveLength(2)
    expect(f.calls.some((url) => url.pathname.endsWith(`/track/${uuid(1)}/album`))).toBe(true)
  })
  it('keeps the ordinary JP album result without additional regional requests', async () => {
    const f = fixture('reissues')
    const fetcher: typeof fetch = async (request, init) => {
      const response = await f.fetcher(request, init)
      if (new URL(String(request)).pathname.endsWith('/album')) {
        const data = (await response.json()) as { content: Record<string, unknown>[] }
        return Response.json({
          ...data,
          content: data.content.map((album) => ({ ...album, availableCountries: 'JP' })),
        })
      }
      return response
    }
    await expect(resolveSpotifyForRegistration(f.input, undefined, fetcher)).resolves.toBe(link(1))
    expect(f.calls.some((url) => url.searchParams.has('upc'))).toBe(false)
  })
  it('maps a verified guest credit against the Apple feature title and accepts overseas track availability', async () => {
    const f = fixture('reissues')
    const fetcher: typeof fetch = async (request, init) => {
      const url = new URL(String(request))
      const response = await f.fetcher(request, init)
      const data = (await response.json()) as {
        results?: Record<string, unknown>[]
        content?: Record<string, unknown>[]
      }
      if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'us')
        return Response.json({ results: [{ ...required(required(data.results)[1]), trackName: 'English Title' }] })
      if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'jp')
        return Response.json({
          ...data,
          results: required(data.results).map((row) =>
            row.trackName === 'First Song'
              ? { ...row, trackName: '第一曲' }
              : row.trackName === 'Second Song'
                ? { ...row, trackName: 'Second Song (feat. Jevon)' }
                : row,
          ),
        })
      if (url.pathname.endsWith('/track/search'))
        return Response.json({
          totalPages: url.searchParams.has('artist') ? 1 : 8,
          content: url.searchParams.has('artist')
            ? required(data.content).map((row) => ({ ...row, trackTitle: '第一曲' }))
            : [],
        })
      if (url.pathname.endsWith('/track'))
        return Response.json({
          ...data,
          content: required(data.content).map((row) =>
            row.trackTitle === 'Second Song'
              ? {
                  ...row,
                  artists: [...(row.artists as object[]), { id: uuid(91), name: 'Jevon' }],
                  availableCountries: 'US',
                }
              : {
                  ...row,
                  trackTitle: row.trackTitle === 'First Song' ? '第一曲' : row.trackTitle,
                  availableCountries: row.trackTitle === 'First Song' ? 'JP' : 'US',
                },
          ),
        })
      return Response.json(data)
    }
    await expect(resolveSpotifyForRegistration({ ...f.input, title: '第一曲' }, undefined, fetcher)).resolves.toBe(
      link(1),
    )
  })
  it.each(['missing', 'different', 'extra', 'uncredited', 'duration'] as const)(
    'rejects %s non-target credit evidence',
    async (issue) => {
      const f = fixture('reissues')
      const fetcher: typeof fetch = async (request, init) => {
        const url = new URL(String(request))
        const response = await f.fetcher(request, init)
        const data = (await response.json()) as {
          results?: Record<string, unknown>[]
          content?: Record<string, unknown>[]
        }
        if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'us')
          return Response.json({ results: [{ ...required(required(data.results)[1]), trackName: 'English Title' }] })
        if (url.hostname === 'itunes.apple.com' && url.searchParams.get('country') === 'jp')
          return Response.json({
            ...data,
            results: required(data.results).map((row) =>
              row.trackName === 'First Song'
                ? { ...row, trackName: '第一曲' }
                : row.trackName === 'Second Song' && issue !== 'uncredited'
                  ? { ...row, trackName: 'Second Song (feat. Jevon)' }
                  : row,
            ),
          })
        if (url.pathname.endsWith('/track/search'))
          return Response.json({
            totalPages: url.searchParams.has('artist') ? 1 : 8,
            content: url.searchParams.has('artist')
              ? required(data.content).map((row) => ({ ...row, trackTitle: '第一曲' }))
              : [],
          })
        if (url.pathname.endsWith('/track'))
          return Response.json({
            ...data,
            content: required(data.content).map((row) =>
              row.trackTitle === 'Second Song'
                ? {
                    ...row,
                    durationMs: issue === 'duration' ? 224000 : row.durationMs,
                    artists:
                      issue === 'missing'
                        ? row.artists
                        : issue === 'different'
                          ? [...(row.artists as object[]), { id: uuid(91), name: 'Guest' }]
                          : [
                              ...(row.artists as object[]),
                              { id: uuid(91), name: 'Jevon' },
                              ...(issue === 'extra' ? [{ id: uuid(92), name: 'Guest' }] : []),
                            ],
                  }
                : { ...row, trackTitle: row.trackTitle === 'First Song' ? '第一曲' : row.trackTitle },
            ),
          })
        return Response.json(data)
      }
      await expect(
        resolveSpotifyForRegistration({ ...f.input, title: '第一曲' }, undefined, fetcher),
      ).resolves.toBeNull()
    },
  )
  it.each(['foreign', 'reissues', 'partial'] as const)('recovers the JP link from %s evidence', async (mode) => {
    const f = fixture(mode)
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBe(link(1))
    expect(f.calls.length).toBeLessThanOrEqual(7)
    await expect(resolveSpotifyTrack(f.input, undefined, f.fetcher)).resolves.toBeNull()
  })
  it.each([
    ['foreign', 'isrc'],
    ['foreign', 'artist'],
    ['foreign', 'href'],
    ['foreign', 'duration'],
    ['foreign', 'country'],
    ['foreign', 'version'],
    ['foreign', 'upc'],
    ['reissues', 'date'],
    ['reissues', 'duplicate'],
    ['reissues', 'target'],
    ['reissues', 'upc'],
    ['partial', 'duplicate'],
    ['partial', 'target'],
    ['partial', 'date'],
  ] as const)('rejects %s evidence with %s mismatch', async (mode, bad) => {
    const f = fixture(mode, bad)
    await expect(resolveSpotifyForRegistration(f.input, undefined, f.fetcher)).resolves.toBeNull()
  })
})
