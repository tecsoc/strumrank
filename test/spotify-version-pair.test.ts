import { describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration } from '../src/shared/spotify-resolver'

const uuid = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`
const spotifyTrack = (n: number) => `https://open.spotify.com/track/${String(n).padStart(22, 'A')}`
const UPC = '4562129050190'
const DATE = '2024-03-08'
const albumId = uuid(90)
const artist = { id: uuid(91), name: 'Singer', href: 'https://open.spotify.com/artist/AAAAAAAAAAAAAAAAAAAAAA' }
const input = {
  title: 'Demo Song',
  artist: 'Singer',
  appleMusicUrl: 'https://music.apple.com/jp/album/demo/900?i=1000',
}

type Bad =
  | 'swapped'
  | 'missing-label'
  | 'false-jp'
  | 'missing-jp'
  | 'missing-isrc'
  | 'duplicate-time'
  | 'bad-upc'
  | 'missing-upc'
  | 'bad-reverse'
  | 'false-reverse'
  | 'case-duplicate-id'
  | 'gtin-alias'
  | 'wrong-page'
  | 'wrong-artist-id'
  | 'wrong-artist-href'

function fixture(bad?: Bad, deferReverse = false) {
  const calls: URL[] = []
  let enterReverse!: () => void
  let releaseReverse!: () => void
  let enterRoster!: () => void
  let releaseRoster!: () => void
  const reverseEntered = new Promise<void>((resolve) => {
    enterReverse = resolve
  })
  const reverseGate = new Promise<void>((resolve) => {
    releaseReverse = resolve
  })
  const rosterEntered = new Promise<void>((resolve) => {
    enterRoster = resolve
  })
  const rosterGate = new Promise<void>((resolve) => {
    releaseRoster = resolve
  })
  const appleTracks = Array.from({ length: 13 }, (_, index) => {
    const trackName = index === 0 ? 'Demo Song' : index === 1 ? 'Demo Song (ALBUM VERSION)' : `Side Track ${index + 1}`
    const duration = index === 0 ? 301360 : index === 1 ? 280693 : 180000 + index * 12000
    return {
      wrapperType: 'track',
      kind: 'song',
      trackId: 1000 + index,
      artistId: 42,
      artistName: index === 4 ? 'Singer & Guest' : 'Singer',
      collectionId: 900,
      collectionName: 'デモ盤 - Single',
      trackName,
      trackTimeMillis: duration,
      trackNumber: index + 1,
      discNumber: 1,
      trackCount: 13,
      releaseDate: DATE,
    }
  })
  const collection = {
    wrapperType: 'collection',
    collectionId: 900,
    artistId: 42,
    artistName: 'Singer',
    collectionName: 'デモ盤 - Single',
    trackCount: 13,
    releaseDate: DATE,
    upc: UPC,
  }
  const release = {
    id: albumId,
    name: 'デモ盤',
    artists: [artist],
    totalTracks: 13,
    availableCountries: 'JP',
    releaseDateFormat: 'day',
    releaseDate: DATE,
    upc: UPC,
  }
  const roster = appleTracks.map((track, index) => {
    const row = {
      id: bad === 'case-duplicate-id' && index === 2 ? uuid(1).toUpperCase() : uuid(index + 1),
      href: spotifyTrack(index + 1),
      isrc: `JPABC24${String(index).padStart(5, '0')}`,
      trackTitle: index === 0 ? 'Demo Song - Single Version' : index === 1 ? 'Demo Song' : track.trackName,
      durationMs: track.trackTimeMillis,
      availableCountries: 'JP',
      artists: [artist],
      reccoAlbumId: albumId,
    }
    if (bad === 'swapped' && index < 2) return { ...row, durationMs: index === 0 ? 280693 : 301360 }
    if (bad === 'missing-label' && index === 0) return { ...row, trackTitle: 'Demo Song' }
    if ((bad === 'false-jp' || bad === 'missing-jp') && index === 2)
      return { ...row, availableCountries: bad === 'false-jp' ? 'US' : undefined }
    if (bad === 'missing-isrc' && index === 0) return { ...row, isrc: '' }
    if (bad === 'duplicate-time' && index === 2) return { ...row, durationMs: 301360 }
    return row
  })
  // Recco returns an order unrelated to Apple's disc and track positions.
  roster.reverse()
  const response = (url: URL) => {
    if (url.hostname === 'itunes.apple.com') {
      if (url.searchParams.get('country') === 'us') return { resultCount: 1, results: [appleTracks[0]] }
      if (url.searchParams.has('upc')) return { resultCount: 14, results: [collection, ...appleTracks] }
      return { resultCount: 14, results: [collection, ...appleTracks] }
    }
    if (url.pathname.endsWith('/track/search')) return { totalPages: 1, totalElements: 0, content: [] }
    if (url.pathname.endsWith('/album/search'))
      return {
        totalPages: 1,
        totalElements: 1,
        content: [
          bad === 'bad-upc'
            ? { ...release, ean: '4006381333932' }
            : bad === 'missing-upc'
              ? { ...release, upc: undefined }
              : release,
        ],
      }
    if (url.pathname.endsWith(`/track/${uuid(1)}/album`)) {
      if (bad === 'bad-reverse') return { totalPages: 1, totalElements: 0, content: [] }
      if (bad === 'false-reverse')
        return { totalPages: 1, totalElements: 1, content: [{ ...release, releaseDate: '2024-03-09' }] }
      if (bad === 'gtin-alias')
        return {
          totalPages: 1,
          totalElements: 2,
          content: [release, { ...release, id: uuid(92), upc: undefined, ean: `0${UPC}` }],
        }
      if (bad === 'wrong-page') return { totalPages: 1, page: 1, totalElements: 1, content: [release] }
      if (bad === 'wrong-artist-id')
        return { totalPages: 1, totalElements: 1, content: [{ ...release, artists: [{ ...artist, id: uuid(92) }] }] }
      if (bad === 'wrong-artist-href')
        return {
          totalPages: 1,
          totalElements: 1,
          content: [
            { ...release, artists: [{ ...artist, href: 'https://open.spotify.com/artist/BBBBBBBBBBBBBBBBBBBBBB' }] },
          ],
        }
      return { totalPages: 1, totalElements: 1, content: [release] }
    }
    const target = url.pathname.match(/^\/v1\/album\/[^/]+\/track$/u)
    if (target) return { totalPages: 1, totalElements: 13, content: roster }
    if (/^\/v1\/track\/[0-9a-f-]+\/album$/u.test(url.pathname))
      return { totalPages: 1, totalElements: 1, content: [release] }
    return null
  }
  const fetcher: typeof fetch = async (request) => {
    const url = new URL(String(request))
    calls.push(url)
    if (url.pathname.endsWith(`/track/${uuid(1)}/album`)) {
      enterReverse()
      if (deferReverse) await reverseGate
    }
    if (/^\/v1\/album\/[^/]+\/track$/u.test(url.pathname)) {
      enterRoster()
      if (deferReverse) await rosterGate
    }
    const data = response(url)
    return data ? Response.json(data) : new Response(null, { status: 404 })
  }
  return { calls, fetcher, roster, reverseEntered, releaseReverse, rosterEntered, releaseRoster }
}

describe('Spotify version pair release proof', () => {
  it('resolves the plain Apple track from inverse single and album labels without relying on roster order', async () => {
    const f = fixture()
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBe(spotifyTrack(1))
    expect(f.calls.filter((url) => /^\/v1\/track\/[0-9a-f-]+\/album$/u.test(url.pathname))).toHaveLength(1)
  })

  it.each([
    'swapped',
    'missing-label',
    'false-jp',
    'missing-jp',
    'missing-isrc',
    'duplicate-time',
    'bad-upc',
    'missing-upc',
    'bad-reverse',
    'false-reverse',
    'case-duplicate-id',
    'gtin-alias',
    'wrong-page',
    'wrong-artist-id',
    'wrong-artist-href',
  ] as const)('rejects an inconsistent version-pair proof (%s)', async (bad) => {
    const f = fixture(bad)
    await expect(resolveSpotifyForRegistration(input, undefined, f.fetcher)).resolves.toBeNull()
  })

  it('notifies at the boundary before reverse album verification', async () => {
    const f = fixture()
    const onBackgroundProof = vi.fn()
    await expect(
      resolveSpotifyForRegistration(input, undefined, f.fetcher, undefined, { onBackgroundProof }),
    ).resolves.toBe(spotifyTrack(1))
    expect(onBackgroundProof).toHaveBeenCalledTimes(1)
    expect(f.calls.filter((url) => url.pathname.endsWith(`/track/${uuid(1)}/album`))).toHaveLength(1)
  })
  it('keeps the legacy registration lookup when background proof is disabled', async () => {
    const f = fixture()
    await expect(
      resolveSpotifyForRegistration(input, undefined, f.fetcher, undefined, { backgroundProof: false }),
    ).resolves.toBeNull()
    expect(f.calls.some((url) => url.pathname.endsWith(`/track/${uuid(1)}/album`))).toBe(false)
  })
})
