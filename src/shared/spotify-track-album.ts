import {
  barcode,
  day,
  isRow,
  jpAvailable,
  matchAlbum,
  type Recording,
  type RequestJson,
  type Row,
  text,
  UUID,
} from './spotify-catalog'

const normalizedId = (value: string) => value.toLowerCase()
const normalizedBarcode = (value: string | null) => value?.padStart(14, '0') ?? null

/** Confirms one exact, complete Japanese release in a track's reverse album lookup. */
export async function confirmTrackAlbum(
  recording: Recording,
  album: NonNullable<ReturnType<typeof matchAlbum>>,
  upc: string,
  trackId: string,
  request: RequestJson,
): Promise<Row | null> {
  if (
    (request.remaining?.() ?? 0) < 1 ||
    !UUID.test(trackId) ||
    !UUID.test(album.id) ||
    !UUID.test(album.artist.id) ||
    !text(album.artist.name) ||
    album.released !== recording.released ||
    normalizedBarcode(barcode(album)) !== normalizedBarcode(upc)
  )
    return null
  const result = await request(new URL(`https://api.reccobeats.com/v1/track/${trackId}/album`))
  if (
    !isRow(result) ||
    result.totalPages !== 1 ||
    (result.page !== undefined && result.page !== 0) ||
    (result.number !== undefined && result.number !== 0) ||
    !Array.isArray(result.content) ||
    result.content.length > 50 ||
    !result.content.every(isRow) ||
    (result.totalElements !== undefined &&
      (typeof result.totalElements !== 'number' ||
        !Number.isSafeInteger(result.totalElements) ||
        result.totalElements !== result.content.length))
  )
    return null
  const rows = result.content
  if (
    rows.some((row) => !text(row.id) || !UUID.test(row.id)) ||
    new Set(rows.map((row) => normalizedId(row.id as string))).size !== rows.length
  )
    return null
  const matches = rows.filter((row) => normalizedId(row.id as string) === normalizedId(album.id))
  if (matches.length !== 1) return null
  const row = matches[0]
  if (!row) return null
  const verified = matchAlbum(row, recording)
  if (
    !verified ||
    row.releaseDateFormat !== 'day' ||
    day(row.releaseDate) !== recording.released ||
    row.totalTracks !== recording.trackCount ||
    !jpAvailable(row.availableCountries) ||
    normalizedId(verified.artist.id) !== normalizedId(album.artist.id) ||
    verified.artist.name !== album.artist.name ||
    normalizedBarcode(barcode(row)) !== normalizedBarcode(upc) ||
    (verified.artist.href && album.artist.href && verified.artist.href !== album.artist.href)
  )
    return null
  if (
    rows.some(
      (other) =>
        normalizedId(other.id as string) !== normalizedId(album.id) &&
        normalizedBarcode(barcode(other)) === normalizedBarcode(upc),
    )
  )
    return null
  return row
}
