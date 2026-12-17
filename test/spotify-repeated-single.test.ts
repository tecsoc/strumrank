import { describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../src/shared/spotify-resolver'

const appleArtistId = 1486113150,
  collectionId = 1564752132,
  songId = 1564752145
const reccoArtistId = '4d9c5b8f-b109-42ca-a413-91d6f70d3cba'
const albumId = '994e99c1-7e26-41b9-bb7f-ad648f5fd8c7'
const isrc = 'JPPO02100710',
  upc = '00602438084005'
const spotifyId = '51oc6MEsXTpnPn6GOw5VuP'
const url = `https://open.spotify.com/track/${spotifyId}`
const collection = {
  wrapperType: 'collection',
  collectionId,
  artistId: appleArtistId,
  artistName: '藤井 風',
  collectionName: 'きらり - Single',
  trackCount: 1,
  releaseDate: '2021-05-03T07:00:00Z',
  upc,
}
const track = {
  wrapperType: 'track',
  kind: 'song',
  trackId: songId,
  artistId: appleArtistId,
  artistName: '藤井 風',
  collectionId,
  collectionName: 'きらり - Single',
  trackName: 'きらり',
  trackCount: 1,
  discNumber: 1,
  trackNumber: 1,
  trackTimeMillis: 231882,
  releaseDate: '2021-05-03T12:00:00Z',
}
const reccoArtist = {
  id: reccoArtistId,
  name: 'Fujii Kaze',
  href: 'https://open.spotify.com/artist/6bDWAcdtVR3WHz2xtiIPUi',
}
const candidate = (n: number) => ({
  id: `5ea040ec-8041-40d0-9883-e95445fc6e1${n}`,
  trackTitle: 'きらり',
  artists: [reccoArtist],
  durationMs: 231882,
  isrc,
  href: `https://open.spotify.com/track/${['51oc6MEsXTpnPn6GOw5VuP', '3ciqhcLmXP4hVGBD98QlEj', '0oz4Oh0zx4XRZnS6Z1rr0M'][n - 1]}`,
  availableCountries: 'JP,US',
})
const album = {
  id: albumId,
  albumType: 'single',
  artists: [reccoArtist],
  totalTracks: 1,
  href: 'https://open.spotify.com/album/4QjNVlIw8Rx6jItSZtn2VS',
  name: 'きらり',
  availableCountries: 'JP,US',
  releaseDate: '2021-05-03',
  releaseDateFormat: 'day',
  upc,
}
const filler = Array.from({ length: 22 }, (_, i) => ({
  ...candidate(1),
  id: `9c4d6905-d391-4759-a310-2e823306b34${i % 10}`,
  trackTitle: `別曲${i}`,
  href: `https://open.spotify.com/track/2UKLqM270fo9RCu9Fdpmc${i % 10}`,
}))

function fixture(
  options: { search?: unknown[]; roster?: unknown[]; extraSearchRows?: unknown[]; holdProof?: boolean } = {},
) {
  const calls: URL[] = []
  let proofStarted!: () => void
  let releaseProof!: () => void
  const proof = new Promise<void>((resolve) => {
    proofStarted = resolve
  })
  const proofGate = new Promise<void>((resolve) => {
    releaseProof = resolve
  })
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const request = new URL(String(input))
    calls.push(request)
    if (request.hostname === 'itunes.apple.com' && request.searchParams.has('upc'))
      return Response.json({ results: [collection, track] })
    if (request.hostname === 'itunes.apple.com' && request.searchParams.get('country') === 'us')
      return Response.json({ results: [{ ...track, trackName: 'Kirari', artistName: 'Fujii Kaze' }] })
    if (request.hostname === 'itunes.apple.com') return Response.json({ results: [collection, track] })
    if (request.pathname.endsWith('/track/search'))
      return Response.json({
        page: 0,
        size: 25,
        totalPages: 6,
        totalElements: 142,
        content: [
          ...(options.search ?? [candidate(1), candidate(2), candidate(3)]),
          ...(options.extraSearchRows ?? []),
          ...filler,
        ].slice(0, 25),
      })
    if (request.pathname.endsWith('/album/search')) {
      proofStarted()
      if (options.holdProof) await proofGate
      return Response.json({
        page: 0,
        size: 25,
        totalPages: 2,
        totalElements: 33,
        content: [
          album,
          ...Array.from({ length: 24 }, (_, i) => ({
            ...album,
            id: `a94e99c1-7e26-41b9-bb7f-ad648f5fd8c${i % 10}`,
            name: `Else ${i}`,
          })),
        ],
      })
    }
    if (request.pathname.endsWith(`/album/${albumId}/track`))
      return Response.json({ totalPages: 1, content: options.roster ?? [candidate(1)] })
    if (request.pathname.endsWith(`/track/${candidate(1).id}/album`))
      return Response.json({ totalPages: 1, content: [album] })
    return new Response('', { status: 404 })
  })
  return { calls, fetcher, proof, releaseProof }
}

function timedTwinFixture(
  title: string,
  secondDurationOffset = 500,
  contradiction?: 'isrc' | 'duplicate-id' | 'duplicate-href',
  singleAlbumPage = false,
  incompleteSinglePage = false,
  candidateOffsets?: number[],
  hasLaterRelease = false,
  englishArtistAlias = false,
  badSearchMetadata?: 'page' | 'number' | 'size' | 'count',
) {
  const calls: URL[] = []
  const artist = {
    id: '123e4567-e89b-42d3-a456-426614174901',
    name: 'Paper Lanterns',
    href: 'https://open.spotify.com/artist/AAAAAAAAAAAAAAAAAAAAAA',
  }
  const albumId = '123e4567-e89b-42d3-a456-426614174903'
  const releaseDate = '2022-04-08'
  const upc = '036000291452'
  const collection = {
    wrapperType: 'collection',
    collectionId: 700001,
    artistId: 700002,
    artistName: englishArtistAlias ? '紙灯り' : 'Paper Lanterns',
    collectionName: `${title} - Single`,
    trackCount: 1,
    releaseDate: `${releaseDate}T07:00:00Z`,
    upc,
  }
  const appleTrack = {
    wrapperType: 'track',
    kind: 'song',
    trackId: 700003,
    artistId: 700002,
    artistName: englishArtistAlias ? '紙灯り' : 'Paper Lanterns',
    collectionId: 700001,
    collectionName: `${title} - Single`,
    trackName: title,
    trackCount: 1,
    discNumber: 1,
    trackNumber: 1,
    trackTimeMillis: 210000,
    releaseDate: `${releaseDate}T12:00:00Z`,
  }
  const laterCollection = {
    ...collection,
    collectionId: 700004,
    collectionName: `${title} EP`,
    trackCount: 2,
    releaseDate: '2022-05-08T07:00:00Z',
  }
  const laterTracks = [
    {
      ...appleTrack,
      trackId: 700005,
      collectionId: laterCollection.collectionId,
      collectionName: laterCollection.collectionName,
      trackCount: 2,
      releaseDate: '2022-05-08T12:00:00Z',
      trackNumber: 1,
    },
    {
      ...appleTrack,
      trackId: 700006,
      collectionId: laterCollection.collectionId,
      collectionName: laterCollection.collectionName,
      trackCount: 2,
      releaseDate: '2022-05-08T12:00:00Z',
      trackNumber: 2,
      trackName: 'Paper Lantern B Side',
      trackTimeMillis: 180000,
    },
  ]
  const candidateRow = (n: number, offset = 0, isrc = 'USAAA2200001', duplicateId = false, duplicateHref = false) => ({
    id: `123e4567-e89b-42d3-a456-42661417491${duplicateId ? 1 : n}`,
    trackTitle: title,
    artists: [artist],
    durationMs: 210000 + offset,
    isrc,
    href: `https://open.spotify.com/track/${String(duplicateHref ? 1 : n).padStart(22, 'A')}`,
    availableCountries: 'JP,US',
  })
  const targetAlbum = {
    id: albumId,
    albumType: 'single',
    artists: [artist],
    totalTracks: 1,
    href: 'https://open.spotify.com/album/BBBBBBBBBBBBBBBBBBBBBB',
    name: title,
    availableCountries: 'JP,US',
    releaseDate,
    releaseDateFormat: 'day',
    upc,
  }
  const targetTrack = { ...candidateRow(1), reccoAlbumId: albumId }
  const fillerAlbums = Array.from({ length: 24 }, (_, index) => ({
    ...targetAlbum,
    id: `123e4567-e89b-42d3-a456-4266141759${String(index).padStart(2, '0')}`,
    name: `Other Paper ${index}`,
  }))
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const request = new URL(String(input))
    calls.push(request)
    if (request.hostname === 'itunes.apple.com' && request.searchParams.has('upc'))
      return Response.json({
        results: hasLaterRelease ? [laterCollection, ...laterTracks, collection, appleTrack] : [collection, appleTrack],
      })
    if (request.hostname === 'itunes.apple.com' && request.searchParams.get('country') === 'us')
      return Response.json({ results: [{ ...appleTrack, trackName: title, artistName: 'Paper Lanterns' }] })
    if (request.hostname === 'itunes.apple.com') return Response.json({ results: [collection, appleTrack] })
    if (request.pathname.endsWith('/track/search'))
      return Response.json({
        totalPages: 1,
        totalElements:
          badSearchMetadata === 'count' ? (candidateOffsets?.length ?? 2) + 1 : (candidateOffsets?.length ?? 2),
        page: badSearchMetadata === 'page' ? 1 : 0,
        number: badSearchMetadata === 'number' ? 1 : 0,
        size: badSearchMetadata === 'size' ? 24 : 25,
        content: (candidateOffsets ?? [0, secondDurationOffset]).map((offset, index) =>
          candidateRow(
            index + 1,
            offset,
            contradiction === 'isrc' && index === 1 ? 'USAAA2200002' : 'USAAA2200001',
            contradiction === 'duplicate-id' && index === 1,
            contradiction === 'duplicate-href' && index === 1,
          ),
        ),
      })
    if (request.pathname.endsWith('/album/search'))
      return Response.json({
        page: 0,
        number: 0,
        size: 25,
        totalPages: singleAlbumPage ? 1 : 2,
        totalElements: incompleteSinglePage ? 2 : singleAlbumPage ? 1 : 30,
        content: singleAlbumPage ? [targetAlbum] : [targetAlbum, ...fillerAlbums],
      })
    if (request.pathname.endsWith(`/album/${albumId}/track`))
      return Response.json({ totalPages: 1, totalElements: 1, content: [targetTrack] })
    if (request.pathname.endsWith(`/track/${candidateRow(1).id}/album`))
      return Response.json({ totalPages: 1, totalElements: 1, content: [targetAlbum] })
    return new Response('', { status: 404 })
  })
  return { calls, fetcher }
}

describe('repeated Spotify candidates for a single', () => {
  const input = {
    title: 'きらり',
    artist: '藤井 風',
    appleMusicUrl: `https://music.apple.com/jp/album/kirari/${collectionId}?i=${songId}`,
  }
  it('proves the album page from three repeated candidates', async () => {
    const { fetcher, calls } = fixture()
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBe(url)
    expect(calls).toHaveLength(7)
  })
  it('declines a contradictory ISRC for the same JP artist', async () => {
    const rows = [candidate(1), candidate(2), { ...candidate(3), isrc: 'JPPO02100711' }]
    await expect(resolveSpotifyForRegistration(input, undefined, fixture({ search: rows }).fetcher)).resolves.toBeNull()
  })
  it('declines a hidden title variant reusing a selected Spotify ID and URL', async () => {
    const hidden = { ...candidate(1), trackTitle: 'きらり - Live', isrc: 'JPPO02100711' }
    await expect(
      resolveSpotifyForRegistration(input, undefined, fixture({ extraSearchRows: [hidden] }).fetcher),
    ).resolves.toBeNull()
  })
  it('declines an alternate locale URL for a selected Spotify track ID', async () => {
    const hidden = {
      ...candidate(1),
      id: '01040667-788a-405a-9c0e-4974e63d8242',
      href: 'https://open.spotify.com/intl-ja/track/51oc6MEsXTpnPn6GOw5VuP/',
      trackTitle: 'きらり - Live',
      isrc: 'JPPO02100711',
    }
    await expect(
      resolveSpotifyForRegistration(input, undefined, fixture({ extraSearchRows: [hidden] }).fetcher),
    ).resolves.toBeNull()
  })
  it('declines a roster target outside the original candidate set', async () => {
    const { fetcher } = fixture({
      roster: [
        {
          ...candidate(1),
          id: '01040667-788a-405a-9c0e-4974e63d8242',
          href: 'https://open.spotify.com/track/3zbKiko8V3u2yn1RcT8xBZ',
        },
      ],
    })
    await expect(resolveSpotifyForRegistration(input, undefined, fetcher)).resolves.toBeNull()
  })
  it.each([
    ['Paper Lantern', 500, false],
    ['Quiet Window', 0, true],
  ])('proves a single from two close same-ISRC candidates for %s', async (title, offset, singleAlbumPage) => {
    const { calls, fetcher } = timedTwinFixture(title, offset, undefined, singleAlbumPage)
    const onBackgroundProof = vi.fn()
    await expect(
      resolveSpotifyForRegistration(
        { title, artist: 'Paper Lanterns', appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003' },
        undefined,
        fetcher,
        undefined,
        { onBackgroundProof },
      ),
    ).resolves.toBe('https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAA1')
    expect(onBackgroundProof).toHaveBeenCalledTimes(1)
    expect(calls.filter((item) => item.pathname.endsWith('/album/search'))).toHaveLength(1)
  })
  it('proves three close same-ISRC alias candidates including a -2ms timing match with a later Apple release present', async () => {
    const title = 'Copper Sky'
    const { calls, fetcher } = timedTwinFixture(title, 500, undefined, false, false, [0, 798, -2], true, true)
    const onBackgroundProof = vi.fn()
    await expect(
      resolveSpotifyForRegistration(
        { title, artist: '紙灯り', appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003' },
        undefined,
        fetcher,
        undefined,
        { onBackgroundProof },
      ),
    ).resolves.toBe('https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAA1')
    expect(onBackgroundProof).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(7)
    expect(calls.filter((item) => item.pathname.endsWith('/album/search'))).toHaveLength(1)
  })
  it('keeps the legacy lookup when the background proof is disabled', async () => {
    const { calls, fetcher } = timedTwinFixture('Paper Lantern')
    await expect(
      resolveSpotifyForRegistration(
        {
          title: 'Paper Lantern',
          artist: 'Paper Lanterns',
          appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003',
        },
        undefined,
        fetcher,
        undefined,
        { backgroundProof: false },
      ),
    ).resolves.toBeNull()
    expect(calls.some((item) => item.pathname.endsWith('/album/search'))).toBe(false)
  })
  it('keeps click lookup traffic unchanged for verified English alias candidates', async () => {
    const { calls, fetcher } = timedTwinFixture('Copper Sky', 500, undefined, false, false, [0, 798, -2], false, true)
    await expect(
      resolveSpotifyForRegistration(
        {
          title: 'Copper Sky',
          artist: '紙灯り',
          appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003',
        },
        undefined,
        fetcher,
        undefined,
        { backgroundProof: false },
      ),
    ).resolves.toBeNull()
    expect(calls.some((item) => item.pathname.endsWith('/album/search'))).toBe(false)
  })
  it('rejects same-title candidates with contradictory ISRCs before album proof', async () => {
    const { calls, fetcher } = timedTwinFixture('Paper Lantern', 500, 'isrc')
    await expect(
      resolveSpotifyForRegistration(
        {
          title: 'Paper Lantern',
          artist: 'Paper Lanterns',
          appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003',
        },
        undefined,
        fetcher,
      ),
    ).resolves.toBeNull()
    expect(calls.some((item) => item.pathname.endsWith('/album/search'))).toBe(false)
  })
  it.each(['duplicate-id', 'duplicate-href'] as const)(
    'rejects candidates whose %s is reused',
    async (contradiction) => {
      const { calls, fetcher } = timedTwinFixture('Paper Lantern', 500, contradiction)
      await expect(
        resolveSpotifyForRegistration(
          {
            title: 'Paper Lantern',
            artist: 'Paper Lanterns',
            appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003',
          },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
      expect(calls.some((item) => item.pathname.endsWith('/album/search'))).toBe(false)
    },
  )
  it('rejects an incomplete single-page album search before release proof', async () => {
    const { calls, fetcher } = timedTwinFixture('Paper Lantern', 500, undefined, true, true)
    await expect(
      resolveSpotifyForRegistration(
        {
          title: 'Paper Lantern',
          artist: 'Paper Lanterns',
          appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003',
        },
        undefined,
        fetcher,
      ),
    ).resolves.toBeNull()
    expect(calls.some((item) => item.pathname.endsWith('/album/123e4567-e89b-42d3-a456-426614174903/track'))).toBe(
      false,
    )
  })
  it.each(['page', 'number', 'size', 'count'] as const)(
    'rejects contradictory complete-track-search metadata: %s',
    async (badSearchMetadata) => {
      const { calls, fetcher } = timedTwinFixture(
        'Copper Sky',
        798,
        undefined,
        false,
        false,
        [0, 798, -2],
        false,
        true,
        badSearchMetadata,
      )
      await expect(
        resolveSpotifyForRegistration(
          {
            title: 'Copper Sky',
            artist: '紙灯り',
            appleMusicUrl: 'https://music.apple.com/jp/album/paper/700001?i=700003',
          },
          undefined,
          fetcher,
        ),
      ).resolves.toBeNull()
      expect(calls.some((item) => item.pathname.endsWith('/album/search'))).toBe(false)
    },
  )
  it('finishes the background proof after the waiting click is released', async () => {
    const { fetcher, proof, releaseProof } = fixture({ holdProof: true })
    const registration = resolveSpotifyForRegistration(input, undefined, fetcher)
    await proof
    await expect(resolveSpotifyTrack(input, undefined, fetcher)).resolves.toBeNull()
    releaseProof()
    await expect(registration).resolves.toBe(url)
  })
})
