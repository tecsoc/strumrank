import { safeSpotifyTrackUrl } from './links'
import { readCatalogResponse } from './spotify-catalog-response'
import { extractAppleMusicTrackIds, sameAppleDisplayMetadata } from './spotify-identity'

class TemporaryCatalogError extends Error {}
export type TrackInput = {
  title: string
  artist: string
  appleMusicUrl?: string | null
}
export type Row = Record<string, unknown>
export type RequestJson = ((url: URL) => Promise<unknown>) & {
  remaining?: () => number
  onBackgroundProof?: () => void
  backgroundProof?: boolean
}
export function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
export function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
export function barcode(album: Row) {
  const value = album.upc ?? album.ean
  if (!text(value) || !/^(?=.*[1-9])(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)) return null
  if (album.ean != null && (!text(album.ean) || album.ean.padStart(14, '0') !== value.padStart(14, '0'))) return null
  const sum = [...value].reverse().reduce((n, digit, i) => n + Number(digit) * (i % 2 ? 3 : 1), 0)
  return sum % 10 === 0 ? value : null
}
export function strict(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}
function albumName(value: string) {
  return strict(value)
    .replace(/\s+-\s+(single|ep)$/, '')
    .trim()
}
export function day(value: unknown): number | null {
  if (!text(value)) return null
  const match = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value)
  if (!match) return null
  const time = Date.parse(`${match[1]}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === match[1] ? time : null
}
// 1 回の照合の上限。クリックも登録もこの範囲で終え、枠を使い切ったら検索に戻す。
const MAX_REQUESTS = 7
// URL は固定の API と検証済みの ID だけで組み立てる。利用者の Cookie・参照元・入力 URL は送らない。
export function catalogRequest(signal: AbortSignal, fetcher: typeof fetch): RequestJson {
  const responses = new Map<string, Promise<unknown>>()
  let attempts = 0
  async function read(url: URL) {
    const options = {
      method: 'GET',
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    } as const
    let response: Response
    try {
      response = await fetcher(url, options)
    } catch {
      signal.throwIfAborted()
      throw new TemporaryCatalogError()
    }
    if (response.status >= 500) throw new TemporaryCatalogError()
    if (!response.ok) throw new Error('catalog lookup failed')
    try {
      const data: unknown = await readCatalogResponse(response, url, signal)
      signal.throwIfAborted()
      return data
    } catch (error) {
      signal.throwIfAborted()
      // 応答の途中で切断された場合のみ一時障害として扱い、不正な JSON は採用しない。
      if (error instanceof TypeError) throw new TemporaryCatalogError()
      throw error
    }
  }
  const request: RequestJson = async (url) => {
    signal.throwIfAborted()
    const prior = responses.get(url.href)
    if (prior) return prior
    if (attempts >= MAX_REQUESTS) throw new Error('catalog request limit')
    attempts += 1
    const result = read(url)
    responses.set(url.href, result)
    return result
  }
  request.remaining = () => MAX_REQUESTS - attempts
  return request
}

export const isAscii = (value: string) => /^\p{ASCII}+$/u.test(value)
export function trackSearchTerm(term: string) {
  const value = term.replace(/[！!？?。、，,.]+$/u, '').trim()
  return [...value].length >= 3 ? value : ''
}
export function trackSearchUrl(term: string, artist?: string) {
  const url = new URL('https://api.reccobeats.com/v1/track/search')
  url.search = new URLSearchParams({ searchText: term, size: '25' }).toString()
  if (artist) url.searchParams.set('artist', artist)
  return url
}

async function apple(request: RequestJson, params: Record<string, string>) {
  const url = new URL('https://itunes.apple.com/lookup')
  url.search = new URLSearchParams(params).toString()
  const data = await request(url)
  // UPC の該当なしと、応答が壊れている場合を区別する。
  if (
    !isRow(data) ||
    !Array.isArray(data.results) ||
    !data.results.every(isRow) ||
    (data.resultCount !== undefined && data.resultCount !== data.results.length)
  )
    throw new Error('invalid Apple response')
  return data.results
}
export function lookupJapan(
  request: RequestJson,
  key:
    | {
        id: string
      }
    | {
        upc: string
      },
) {
  return apple(request, { country: 'jp', lang: 'ja_jp', ...key, entity: 'song', limit: '200' })
}
export type AppleTrack = Row & {
  trackId: number
  artistId: number
  collectionId: number
  trackName: string
  artistName: string
  trackTimeMillis: number
}
export function isAppleTrack(row: Row): row is AppleTrack {
  return (
    row.wrapperType === 'track' &&
    (row.kind === undefined || row.kind === 'song') &&
    positive(row.trackId) &&
    positive(row.artistId) &&
    positive(row.collectionId) &&
    text(row.trackName) &&
    text(row.artistName) &&
    positive(row.trackTimeMillis)
  )
}
function uniqueTracks(rows: Row[]) {
  const tracks = new Map<number, AppleTrack>()
  for (const row of rows) {
    if (!isAppleTrack(row)) return null
    const previous = tracks.get(row.trackId)
    if (
      previous &&
      ['trackName', 'artistId', 'artistName', 'collectionName', 'trackTimeMillis', 'releaseDate'].some(
        (key) => previous[key] !== row[key],
      )
    )
      return null
    tracks.set(row.trackId, row)
  }
  return tracks
}
export const DURATION_TOLERANCE_MS = 40
// 日・米の表記とアルバム情報を一度だけ検証し、曲検索と UPC 照合で同じ結果を使う。
export async function identifyRecording(input: TrackInput, request: RequestJson, registration = false) {
  const ids = extractAppleMusicTrackIds(input.appleMusicUrl)
  if (!ids || !text(input.title) || !text(input.artist)) return null
  let collectionId = ids.collectionId
  if (!collectionId) {
    const rows = await lookupJapan(request, { id: ids.trackId })
    const matches = rows.filter((row) => row.wrapperType === 'track' && String(row.trackId) === ids.trackId)
    const id = matches[0]?.collectionId
    if (!positive(id) || matches.some((row) => row.collectionId !== id)) return null
    collectionId = String(id)
  }
  const rows = await lookupJapan(request, { id: collectionId })
  const collections = rows.filter(
    (row) => row.wrapperType === 'collection' && String(row.collectionId) === collectionId,
  )
  const collection = collections[0]
  const released = day(collection?.releaseDate)
  if (
    !collection ||
    collections.length !== 1 ||
    !positive(collection.trackCount) ||
    !text(collection.collectionName) ||
    released === null
  )
    return null
  const albumRows = rows.filter((row) => row.wrapperType === 'track' && String(row.collectionId) === collectionId)
  // 特典映像だけを分離する。再生時間が欠けた音源の読み飛ばしはしない。
  const videos = albumRows.filter((row) => row.kind === 'music-video')
  if (new Set(videos.map((video) => video.trackId)).size !== videos.length) return null
  const tracks = uniqueTracks(albumRows.filter((row) => row.kind !== 'music-video'))
  if (!tracks || tracks.size + videos.length !== collection.trackCount) return null
  const jp = tracks.get(Number(ids.trackId))
  if (
    !jp ||
    String(jp.trackId) !== ids.trackId ||
    !text(jp.collectionName) ||
    !sameAppleDisplayMetadata(jp.trackName, input.title) ||
    !sameAppleDisplayMetadata(jp.artistName, input.artist)
  )
    return null
  const compilation = collection.artistId !== undefined && collection.artistId !== jp.artistId
  if (compilation && (!text(collection.artistName) || strict(collection.artistName) !== 'various artists')) return null
  const requiresEdition = compilation || videos.length > 0
  if (requiresEdition && (!registration || (compilation && videos.length > 0))) return null
  if (videos.some((v) => !positive(v.trackId) || !text(v.trackName) || strict(v.trackName) === strict(jp.trackName)))
    return null
  const titles = new Set([strict(jp.trackName)])
  const artists = new Set([strict(jp.artistName)])
  const albums = new Set([albumName(collection.collectionName), albumName(jp.collectionName)])
  const ambiguous = () =>
    [...tracks.values()].some(
      (row) =>
        row.trackId !== jp.trackId &&
        (row.artistId === jp.artistId || artists.has(strict(row.artistName))) &&
        titles.has(strict(row.trackName)) &&
        Math.abs(row.trackTimeMillis - jp.trackTimeMillis) <= DURATION_TOLERANCE_MS,
    )
  if (ambiguous()) return null
  // 短い邦題の検索には同じ録音と確認できた公式の英語表記だけを使う。
  let aliasTitle = ''
  let aliasArtist = ''
  // 特典付き・コンピ盤は元の日本盤の表記でのみ厳密照合。米国未配信 (0 件) は日本語のまま続行。
  let usRows: Row[] = []
  let appleUnavailable = false
  if (!requiresEdition) {
    const english = apple(request, { country: 'us', id: ids.trackId }).catch((error: unknown) => {
      if (!(error instanceof TemporaryCatalogError)) throw error
      appleUnavailable = true
      return []
    })
    // 日本盤の曲・歌手を確認した後、英語表記に依存しない最初の検索だけを先に開始。
    // catalogRequest が同じ URL の応答を共有する。短い曲名・英字・共演は検索条件が確定するまで待つ。
    const term = trackSearchTerm(jp.trackName)
    if (registration && term && !isAscii(term) && !jp.artistName.includes('×')) {
      // 片方が失敗しても進行中の応答を取りこぼさず、追加の照会に進まない。
      const [aliases, search] = await Promise.allSettled([english, request(trackSearchUrl(term))])
      if (aliases.status === 'rejected') throw aliases.reason
      if (search.status === 'rejected') throw search.reason
      usRows = aliases.value
    } else {
      usRows = await english
    }
  }
  const us = usRows[0]
  if (
    us &&
    usRows.length === 1 &&
    us.trackId === jp.trackId &&
    us.artistId === jp.artistId &&
    us.collectionId === jp.collectionId &&
    us.trackTimeMillis === jp.trackTimeMillis &&
    text(us.trackName) &&
    text(us.artistName)
  ) {
    aliasTitle = us.trackName
    aliasArtist = us.artistName
    titles.add(strict(aliasTitle))
    artists.add(strict(aliasArtist))
    if (text(us.collectionName)) albums.add(albumName(us.collectionName))
    if (ambiguous()) return null
  }
  return {
    jp,
    titles,
    artists,
    albums,
    aliasTitle,
    aliasArtist,
    released,
    trackCount: tracks.size,
    audio: [...tracks.values()],
    collection,
    compilation,
    videos,
    requiresEdition,
    canCheckUpc:
      !appleUnavailable && !requiresEdition && collection.artistId === jp.artistId && albumRows.length === tracks.size,
    canVerifyEdition:
      !appleUnavailable &&
      positive(collection.artistId) &&
      text(collection.artistName) &&
      collections.length === 1 &&
      rows.length === albumRows.length + 1 &&
      albumRows.length === collection.trackCount &&
      new Set(albumRows.map((t) => t.trackId)).size === albumRows.length &&
      albumRows.every((t) => positive(t.trackNumber) && positive(t.discNumber)) &&
      new Set(albumRows.map((t) => `${t.discNumber}:${t.trackNumber}`)).size === albumRows.length,
  }
}
export type Recording = NonNullable<Awaited<ReturnType<typeof identifyRecording>>>
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export function jpAvailable(value: unknown) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  return list.some((country) => text(country) && country.trim() === 'JP')
}
const VERIFIED_ARTIST_EDITION = {
  appleArtistId: 1489581870,
  japaneseName: '幾田りら',
  unitedStatesName: 'Lilas',
  spotifyArtistHref: 'https://open.spotify.com/artist/1qM11R4ylJyQiPJ0DffE9z',
  reccoLegacyName: 'Lilas Ikuta',
} as const
export function isVerifiedArtistEdition(
  recording: Recording,
  artist: { name?: unknown; rawName?: unknown; href?: unknown },
) {
  const reccoName = typeof artist.rawName === 'string' ? artist.rawName : artist.name
  return (
    recording.jp.artistId === VERIFIED_ARTIST_EDITION.appleArtistId &&
    recording.jp.artistName === VERIFIED_ARTIST_EDITION.japaneseName &&
    recording.aliasArtist === VERIFIED_ARTIST_EDITION.unitedStatesName &&
    text(reccoName) &&
    reccoName === VERIFIED_ARTIST_EDITION.reccoLegacyName &&
    artist.href === VERIFIED_ARTIST_EDITION.spotifyArtistHref
  )
}
function singleArtist(row: Row) {
  if (!Array.isArray(row.artists) || row.artists.length !== 1) return null
  return catalogArtist(row.artists[0])
}
export function catalogArtist(artist: unknown) {
  if (!isRow(artist) || !text(artist.id) || !UUID.test(artist.id) || !text(artist.name)) return null
  return {
    id: artist.id,
    name: strict(artist.name),
    rawName: artist.name,
    href: text(artist.href) ? artist.href : null,
  }
}
function canUseArtistEdition(recording: Recording) {
  return (
    recording.canVerifyEdition &&
    !recording.compilation &&
    recording.videos.length === 0 &&
    recording.jp.artistId === VERIFIED_ARTIST_EDITION.appleArtistId &&
    recording.jp.artistName === VERIFIED_ARTIST_EDITION.japaneseName &&
    recording.aliasArtist === VERIFIED_ARTIST_EDITION.unitedStatesName &&
    recording.audio.every(
      (track) =>
        track.artistId === recording.jp.artistId && strict(track.artistName) === strict(recording.jp.artistName),
    )
  )
}
export function matchTrackArtistEdition(row: unknown, recording: Recording) {
  if (!isRow(row) || !canUseArtistEdition(recording)) return null
  const artist = singleArtist(row)
  if (!artist || recording.artists.has(artist.name) || !isVerifiedArtistEdition(recording, artist)) return null
  const alternateRecording = { ...recording, artists: new Set([artist.name]) }
  const candidate = matchTrack(row, alternateRecording)
  return candidate && Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 1 ? candidate : null
}
function matchTrackWithin(row: unknown, recording: Recording, tolerance: number, requireJapan = true) {
  if (
    !isRow(row) ||
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.trackTitle) ||
    !recording.titles.has(strict(row.trackTitle)) ||
    (requireJapan && !jpAvailable(row.availableCountries)) ||
    !positive(row.durationMs) ||
    Math.abs(row.durationMs - recording.jp.trackTimeMillis) > tolerance ||
    !text(row.isrc) ||
    !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(row.isrc)
  )
    return null
  const artist = singleArtist(row)
  const url = safeSpotifyTrackUrl(row.href)
  return artist && recording.artists.has(artist.name) && url
    ? { id: row.id, artist, url, title: row.trackTitle, duration: row.durationMs, isrc: row.isrc }
    : null
}
export function matchTrack(row: unknown, recording: Recording) {
  return matchTrackWithin(row, recording, DURATION_TOLERANCE_MS)
}
// The release suffix is accepted only when it names the original Japanese edition.
export function originalReleaseLabel(recording: Recording) {
  if (!text(recording.jp.collectionName)) return null
  const name = recording.jp.collectionName.replace(/\s+-\s+(?:single|ep)$/iu, '').trim()
  return [...name].length >= 3 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name) ? name : null
}
export function matchTrackFromRelease(row: unknown, recording: Recording) {
  const label = originalReleaseLabel(recording)
  if (
    !label ||
    !isRow(row) ||
    !text(row.trackTitle) ||
    strict(row.trackTitle) !== strict(`${recording.jp.trackName} - from「${label}」`)
  )
    return null
  return matchTrackWithin(row, { ...recording, titles: new Set([strict(row.trackTitle)]) }, 1)
}
export function matchTrackForTiming(row: unknown, recording: Recording) {
  return matchTrackWithin(row, recording, 2000)
}
// 地域差の照合専用。返却する曲の JP 配信は呼び出し側で別途確認する。
export function matchTrackMetadata(row: unknown, recording: Recording) {
  return matchTrackWithin(row, recording, 2000, false)
}
// 尺を採用判断から分離し、候補の録音 ID 衝突だけを確認する。
export function matchTrackIdentity(row: unknown, recording: Recording) {
  return matchTrackWithin(row, recording, Number.POSITIVE_INFINITY)
}
export type Candidate = NonNullable<ReturnType<typeof matchTrack>>
export function sameCandidate(a: Candidate, b: Candidate) {
  return (
    a.id === b.id &&
    a.artist.id === b.artist.id &&
    a.artist.name === b.artist.name &&
    a.url === b.url &&
    a.title === b.title &&
    a.isrc === b.isrc &&
    a.duration === b.duration
  )
}
export function matchAlbum(row: unknown, recording: Recording, verifyEdition = false) {
  if (
    !isRow(row) ||
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.name) ||
    !recording.albums.has(albumName(row.name)) ||
    !jpAvailable(row.availableCountries) ||
    row.totalTracks !== recording.trackCount ||
    (recording.requiresEdition && !verifyEdition)
  )
    return null
  const released = row.releaseDateFormat === 'day' ? day(row.releaseDate) : null
  const sameYear =
    verifyEdition &&
    row.releaseDateFormat === 'year' &&
    row.releaseDate === String(new Date(recording.released).getUTCFullYear())
  if (!sameYear && (released === null || Math.abs(released - recording.released) > 86400000)) return null
  const artist = singleArtist(row)
  if (!artist || (recording.compilation ? artist.name !== 'various artists' : !recording.artists.has(artist.name)))
    return null
  return { id: row.id, artist, upc: row.upc, ean: row.ean, released }
}
export function matchArtistEditionAlbum(row: unknown, recording: Recording) {
  if (
    !isRow(row) ||
    !canUseArtistEdition(recording) ||
    row.releaseDateFormat !== 'day' ||
    day(row.releaseDate) !== recording.released
  )
    return null
  const artist = singleArtist(row)
  if (!artist || recording.artists.has(artist.name) || !isVerifiedArtistEdition(recording, artist)) return null
  const alternateRecording = { ...recording, artists: new Set([artist.name]) }
  return matchAlbum(row, alternateRecording, true)
}
