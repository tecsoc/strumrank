import { describe, expect, it } from 'vitest'
import { findOriginalRelease } from '../src/shared/spotify-album-resolver'
import type { Candidate, Recording, RequestJson } from '../src/shared/spotify-catalog'

const albumId = '223e4567-e89b-42d3-a456-426614174001'
const artistId = '323e4567-e89b-42d3-a456-426614174002'
const targetId = '123e4567-e89b-42d3-a456-426614174000'
const url = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'
const upc = '123456789012'
const artist = { id: artistId, name: 'Singer' }
const audio = [
  {
    wrapperType: 'track',
    kind: 'song',
    trackId: 101,
    artistId: 9,
    artistName: 'Singer',
    collectionId: 99,
    collectionName: 'Album',
    trackName: 'First Song',
    trackTimeMillis: 200000,
    trackNumber: 1,
    discNumber: 1,
  },
  {
    wrapperType: 'track',
    kind: 'song',
    trackId: 102,
    artistId: 9,
    artistName: 'Singer',
    collectionId: 99,
    collectionName: 'Album',
    trackName: 'Second Song',
    trackTimeMillis: 180000,
    trackNumber: 2,
    discNumber: 1,
  },
]
const collection = {
  wrapperType: 'collection',
  collectionId: 99,
  artistId: 9,
  collectionName: 'Album',
  trackCount: 2,
  releaseDate: '2020-01-02',
  upc,
}
const recording = {
  jp: audio[0],
  audio,
  videos: [],
  trackCount: 2,
  compilation: false,
  canCheckUpc: true,
  canVerifyEdition: true,
  released: Date.parse('2020-01-02T00:00:00Z'),
  collection,
  titles: new Set(['first song']),
  artists: new Set(['singer']),
  albums: new Set(['album']),
} as unknown as Recording
const candidate = {
  id: targetId,
  artist: { ...artist, name: 'singer' },
  url,
  title: 'First Song',
  duration: 200000,
  isrc: 'JPABC2012345',
} as Candidate
const album = {
  id: albumId,
  name: 'Album',
  artists: [artist],
  totalTracks: 2,
  availableCountries: 'JP',
  releaseDateFormat: 'day',
  releaseDate: '2020-01-02',
  upc,
}
const tracks = audio.map((song, i) => ({
  id: i ? '523e4567-e89b-42d3-a456-426614174003' : targetId,
  reccoAlbumId: albumId,
  trackTitle: song.trackName,
  artists: [artist],
  durationMs: song.trackTimeMillis,
  isrc: i ? 'JPABC2012346' : 'JPABC2012345',
  availableCountries: 'JP',
  href: i ? 'https://open.spotify.com/track/ABCDEFGHIJKL0123456789' : url,
}))
function fixture(remaining: number) {
  const calls: URL[] = []
  let answerApple = (_value: unknown) => {}
  let answerRoster = (_value: unknown) => {}
  let failApple = (_error: Error) => {}
  const apple = new Promise<unknown>((resolve, reject) => {
    answerApple = resolve
    failApple = reject
  })
  const roster = new Promise<unknown>((resolve) => {
    answerRoster = resolve
  })
  const request: RequestJson = Object.assign(
    async (address: URL) => {
      calls.push(address)
      if (address.hostname === 'itunes.apple.com') return apple
      if (address.pathname.endsWith('/album')) return { totalPages: 1, content: [album] }
      return roster
    },
    { remaining: () => remaining },
  )
  return { calls, request, answerApple, answerRoster, failApple }
}
describe('independent release evidence', () => {
  it('starts Apple and the roster before either response when two requests remain', async () => {
    const f = fixture(2)
    const result = findOriginalRelease(recording, [candidate], f.request)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(f.calls.map((call) => call.hostname)).toEqual([
      'api.reccobeats.com',
      'itunes.apple.com',
      'api.reccobeats.com',
    ])
    f.answerApple({ results: [collection, ...audio] })
    f.answerRoster({ totalPages: 1, content: tracks })
    await expect(result).resolves.toBe(url)
  })
  it('keeps the requests serial when only one remains and stops on an unmatched UPC', async () => {
    const f = fixture(1)
    const result = findOriginalRelease(recording, [candidate], f.request)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(f.calls.map((call) => call.hostname)).toEqual(['api.reccobeats.com', 'itunes.apple.com'])
    f.answerApple({ results: [] })
    await expect(result).resolves.toBeNull()
    expect(f.calls).toHaveLength(2)
  })
  it('rejects an unmatched UPC even when the roster has already been requested', async () => {
    const f = fixture(2)
    const result = findOriginalRelease(recording, [candidate], f.request)
    f.answerApple({ results: [] })
    f.answerRoster({ totalPages: 1, content: tracks })
    await expect(result).resolves.toBeNull()
    expect(f.calls).toHaveLength(3)
  })
  it('does not start another route after a failed Apple request', async () => {
    const f = fixture(2)
    const result = findOriginalRelease(recording, [candidate], f.request)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    let settled = false
    void result
      .finally(() => {
        settled = true
      })
      .catch(() => {})
    f.failApple(new Error('upstream rate limited'))
    await Promise.resolve()
    expect(settled).toBe(false)
    f.answerRoster({ totalPages: 1, content: tracks })
    await expect(result).rejects.toThrow('upstream rate limited')
    expect(settled).toBe(true)
    expect(f.calls).toHaveLength(3)
  })
})
