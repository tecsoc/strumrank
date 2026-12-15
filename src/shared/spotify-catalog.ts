import { safeSpotifyTrackUrl } from './links'
import { extractAppleMusicTrackIds } from './spotify-identity'

export type TrackInput = { title: string; artist: string; appleMusicUrl?: string | null }
type Row = Record<string, unknown>
export type RequestJson = (url: URL) => Promise<unknown>

export function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
export function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
export function strict(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}
function albumName(value: string) {
  return strict(value)
    .replace(/\s+-\s+(single|ep)$/, '')
    .trim()
}

function day(value: unknown): number | null {
  if (!text(value)) return null
  const match = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value)
  if (!match) return null
  const time = Date.parse(`${match[1]}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === match[1] ? time : null
}

class RateLimited extends Error {}

// URL は固定の API と検証済みの ID だけで組み立てる。利用者の Cookie・参照元・入力 URL は送らない。
export function catalogRequest(signal: AbortSignal, fetcher: typeof fetch): RequestJson {
  return async (url) => {
    signal.throwIfAborted()
    const options = {
      method: 'GET',
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    } as const
    const response = await fetcher(url, options)
    if (response.status === 429 || response.status === 403) throw new RateLimited()
    if (!response.ok) throw new Error('catalog lookup failed')
    const data: unknown = await response.json()
    signal.throwIfAborted()
    return data
  }
}

async function apple(request: RequestJson, params: Record<string, string>) {
  const url = new URL('https://itunes.apple.com/lookup')
  url.search = new URLSearchParams(params).toString()
  const data = await request(url)
  if (!isRow(data) || !Array.isArray(data.results) || !data.results.every(isRow)) return []
  return data.results
}

export function lookupJapan(request: RequestJson, key: { id: string } | { upc: string }) {
  return apple(request, { country: 'jp', lang: 'ja_jp', ...key, entity: 'song', limit: '200' })
}

type AppleTrack = Row & {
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
export async function identifyRecording(input: TrackInput, request: RequestJson) {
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
  const tracks = uniqueTracks(albumRows)
  if (!tracks || tracks.size !== collection.trackCount) return null
  const jp = tracks.get(Number(ids.trackId))
  if (
    !jp ||
    String(jp.trackId) !== ids.trackId ||
    !text(jp.collectionName) ||
    (collection.artistId !== undefined && collection.artistId !== jp.artistId) ||
    strict(jp.trackName) !== strict(input.title) ||
    strict(jp.artistName) !== strict(input.artist)
  )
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
  let usRows: Row[] = []
  try {
    usRows = await apple(request, { country: 'us', id: ids.trackId })
  } catch (error) {
    if (error instanceof RateLimited) throw error
    // 米国に登録のない曲は日本の情報で続行する。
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
    canCheckUpc: collection.artistId === jp.artistId && albumRows.length === tracks.size,
  }
}

export type Recording = NonNullable<Awaited<ReturnType<typeof identifyRecording>>>

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function jpAvailable(value: unknown) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  return list.some((country) => text(country) && country.trim() === 'JP')
}

function singleArtist(row: Row, recording: Recording) {
  if (!Array.isArray(row.artists) || row.artists.length !== 1) return null
  const artist: unknown = row.artists[0]
  if (!isRow(artist) || !text(artist.id) || !UUID.test(artist.id) || !text(artist.name)) return null
  const name = strict(artist.name)
  return recording.artists.has(name) ? { id: artist.id, name } : null
}

export function matchTrack(row: unknown, recording: Recording) {
  if (
    !isRow(row) ||
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.trackTitle) ||
    !recording.titles.has(strict(row.trackTitle)) ||
    !jpAvailable(row.availableCountries) ||
    !positive(row.durationMs) ||
    Math.abs(row.durationMs - recording.jp.trackTimeMillis) > DURATION_TOLERANCE_MS ||
    !text(row.isrc) ||
    !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(row.isrc)
  )
    return null
  const artist = singleArtist(row, recording)
  const url = safeSpotifyTrackUrl(row.href)
  return artist && url
    ? { id: row.id, artist, url, title: row.trackTitle, duration: row.durationMs, isrc: row.isrc }
    : null
}

export function matchAlbum(row: unknown, recording: Recording) {
  if (
    !isRow(row) ||
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.name) ||
    !recording.albums.has(albumName(row.name)) ||
    !jpAvailable(row.availableCountries) ||
    row.totalTracks !== recording.trackCount ||
    row.releaseDateFormat !== 'day'
  )
    return null
  const released = day(row.releaseDate)
  if (released === null || Math.abs(released - recording.released) > 86_400_000) return null
  const artist = singleArtist(row, recording)
  return artist ? { id: row.id, artist, upc: row.upc, ean: row.ean } : null
}
