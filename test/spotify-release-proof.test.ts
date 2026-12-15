import { describe, expect, it } from 'vitest'
import { findOriginalRelease } from '../src/shared/spotify-album-resolver'
import type { Candidate, Recording } from '../src/shared/spotify-catalog'

const targetId = '123e4567-e89b-42d3-a456-426614174000'
const albumId = '223e4567-e89b-42d3-a456-426614174001'
const artistId = '323e4567-e89b-42d3-a456-426614174002'
const targetUrl = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const otherUrl = 'https://open.spotify.com/track/ABCDEFGHIJKL0123456789'
const upc = '123456789012'

function fixture(appleUpc = upc, reccoSideDuration = 180000) {
  const audio = [
    {
      wrapperType: 'track',
      kind: 'song',
      trackId: 101,
      artistId: 9,
      artistName: 'Singer',
      collectionId: 99,
      collectionName: '憂鬱も愛して/ご褒美みたいな日',
      trackName: 'ご褒美みたいな日',
      trackTimeMillis: 200000,
      trackNumber: 2,
      discNumber: 1,
    },
    {
      wrapperType: 'track',
      kind: 'song',
      trackId: 102,
      artistId: 9,
      artistName: 'Singer',
      collectionId: 99,
      collectionName: '憂鬱も愛して/ご褒美みたいな日',
      trackName: '憂鬱も愛して',
      trackTimeMillis: 180000,
      trackNumber: 1,
      discNumber: 1,
    },
  ]
  const recording = {
    jp: { ...audio[0] },
    audio,
    videos: [],
    trackCount: 2,
    compilation: false,
    canCheckUpc: true,
    canVerifyEdition: true,
    released: Date.parse('2020-01-02T00:00:00Z'),
    collection: {
      collectionId: 99,
      artistId: 9,
      artistName: 'Singer',
      collectionName: '憂鬱も愛して/ご褒美みたいな日',
      trackCount: 2,
      releaseDate: '2020-01-02',
    },
    titles: new Set(['ご褒美みたいな日']),
    artists: new Set(['singer']),
    albums: new Set(['憂鬱も愛して/ご褒美みたいな日']),
  } as unknown as Recording
  const candidates = [0, 1, 2].map((i) => ({
    id: i === 0 ? targetId : `423e4567-e89b-42d3-a456-${String(i).padStart(12, '0')}`,
    artist: { id: artistId, name: 'singer' },
    url: targetUrl,
    title: 'ご褒美みたいな日',
    duration: 200007,
    isrc: 'JPABC2012345',
  })) as Candidate[]
  const collection = {
    wrapperType: 'collection',
    collectionId: 99,
    artistId: 9,
    collectionName: '憂鬱も愛して/ご褒美みたいな日',
    trackCount: 2,
    releaseDate: '2020-01-02',
    upc: appleUpc,
  }
  const apple = [collection, ...audio]
  const album = {
    id: albumId,
    name: '憂鬱も愛して/ご褒美みたいな日',
    artists: [{ id: artistId, name: 'Singer' }],
    totalTracks: 2,
    availableCountries: 'JP',
    releaseDateFormat: 'day',
    releaseDate: '2020-01-16',
    upc,
  }
  const tracks = [
    {
      id: targetId,
      reccoAlbumId: albumId,
      trackTitle: 'ご褒美みたいな日',
      artists: [{ id: artistId, name: 'Singer' }],
      durationMs: 200007,
      isrc: 'JPABC2012345',
      href: targetUrl,
      availableCountries: 'JP',
    },
    {
      id: '523e4567-e89b-42d3-a456-426614174003',
      reccoAlbumId: albumId,
      trackTitle: '憂鬱も愛して',
      artists: [{ id: artistId, name: 'Singer' }],
      durationMs: reccoSideDuration,
      isrc: 'JPABC2012346',
      href: otherUrl,
      availableCountries: 'JP',
    },
  ]
  const calls: URL[] = []
  const fetcher = async (request: URL) => {
    calls.push(request)
    return request.hostname === 'itunes.apple.com'
      ? { results: apple }
      : request.pathname.endsWith('/album/search') || request.pathname.endsWith(`/track/${targetId}/album`)
        ? { totalPages: 1, content: [album] }
        : { totalPages: 1, content: tracks }
  }
  return { recording, candidates, fetcher, calls, targetUrl }
}

describe('original Spotify release proof', () => {
  it('proves the Apple UPC release for several same-recording candidates', async () => {
    const f = fixture()
    await expect(findOriginalRelease(f.recording, f.candidates, f.fetcher as never)).resolves.toBe(f.targetUrl)
  })
  it('allows one side-track duration difference below two seconds', async () => {
    const f = fixture(upc, 181350)
    await expect(findOriginalRelease(f.recording, f.candidates, f.fetcher as never)).resolves.toBe(f.targetUrl)
  })
  it('rejects a side-track duration difference of two seconds', async () => {
    const f = fixture(upc, 182000)
    await expect(findOriginalRelease(f.recording, f.candidates, f.fetcher as never)).resolves.toBeNull()
  })
  it('uses the cached track album lookup for a single candidate', async () => {
    const f = fixture()
    const candidate = f.candidates[0]
    if (!candidate) throw new Error('missing fixture candidate')
    await expect(findOriginalRelease(f.recording, [candidate], f.fetcher as never)).resolves.toBe(f.targetUrl)
    expect(f.calls.filter((url) => url.pathname.endsWith(`/track/${targetId}/album`))).toHaveLength(1)
    expect(f.calls.some((url) => url.pathname.endsWith('/album/search'))).toBe(false)
  })
  it('rejects two candidates because their roster is ambiguous', async () => {
    const f = fixture()
    await expect(findOriginalRelease(f.recording, f.candidates.slice(0, 2), f.fetcher as never)).resolves.toBeNull()
    expect(f.calls).toHaveLength(0)
  })
  it.each(['duration', 'isrc'] as const)('rejects a candidate %s mismatch before any request', async (field) => {
    const f = fixture()
    const candidates = f.candidates.map((candidate, index) => ({
      ...candidate,
      ...(field === 'duration'
        ? { duration: index === 1 ? 200041 : candidate.duration }
        : { isrc: index === 1 ? 'JPABC2012346' : candidate.isrc }),
    })) as Candidate[]
    await expect(findOriginalRelease(f.recording, candidates, f.fetcher as never)).resolves.toBeNull()
    expect(f.calls).toHaveLength(0)
  })
  it('rejects an Apple UPC that does not identify the source collection', async () => {
    const f = fixture('999999999999')
    await expect(findOriginalRelease(f.recording, f.candidates, f.fetcher as never)).resolves.toBeNull()
  })
  it.each(['artist', 'recording'] as const)('rejects a side track with a different %s', async (mismatch) => {
    const f = fixture()
    const fetcher = async (url: URL) => {
      const data = (await f.fetcher(url)) as { totalPages?: number; content?: Record<string, unknown>[] }
      if (url.pathname.endsWith('/album/223e4567-e89b-42d3-a456-426614174001/track')) {
        const content = [...(data.content ?? [])]
        const side = { ...content[1] }
        if (mismatch === 'artist') side.artists = [{ id: '923e4567-e89b-42d3-a456-426614174009', name: 'Other' }]
        else side.trackTitle = 'Different song'
        content[1] = side
        return { ...data, content }
      }
      return data
    }
    await expect(findOriginalRelease(f.recording, f.candidates, fetcher as never)).resolves.toBeNull()
  })
})
