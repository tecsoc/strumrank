import { safeSpotifyTrackUrl } from './links'
import {
  barcode,
  DURATION_TOLERANCE_MS,
  isAppleTrack,
  isRow,
  jpAvailable,
  type matchAlbum,
  positive,
  type Recording,
  type RequestJson,
  type Row,
  strict,
  text,
  UUID,
} from './spotify-catalog'
import { confirmTrackAlbum } from './spotify-track-album'

function annotation(value: string) {
  const normalized = strict(value)
  const parenthesized = /^(.*) \(([^()]+)\)$/u.exec(normalized)
  if (parenthesized?.[1] && parenthesized[2]) return { base: parenthesized[1], note: parenthesized[2] }
  const separator = normalized.lastIndexOf(' - ')
  if (separator > 0 && separator + 3 < normalized.length)
    return { base: normalized.slice(0, separator), note: normalized.slice(separator + 3) }
  return { base: normalized, note: '' }
}

function sameAnnotatedTitle(a: string, b: string) {
  if (strict(a) === strict(b)) return true
  const left = annotation(a),
    right = annotation(b)
  return left.base === right.base && left.note === right.note
}

const normalizedId = (value: string) => value.toLowerCase()

function validTrack(item: Row, album: NonNullable<ReturnType<typeof matchAlbum>>) {
  const artists = item.artists
  return (
    text(item.id) &&
    UUID.test(item.id) &&
    text(item.href) &&
    safeSpotifyTrackUrl(item.href) === item.href &&
    text(item.isrc) &&
    /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(item.isrc) &&
    text(item.trackTitle) &&
    positive(item.durationMs) &&
    jpAvailable(item.availableCountries) &&
    Array.isArray(artists) &&
    artists.length === 1 &&
    isRow(artists[0]) &&
    text(artists[0].id) &&
    UUID.test(artists[0].id) &&
    normalizedId(artists[0].id) === normalizedId(album.artist.id) &&
    text(artists[0].name) &&
    strict(artists[0].name) === album.artist.name &&
    (artists[0].href === undefined || !album.artist.href || artists[0].href === album.artist.href) &&
    (item.reccoAlbumId === undefined ||
      (text(item.reccoAlbumId) && normalizedId(item.reccoAlbumId) === normalizedId(album.id))) &&
    (item.albumId === undefined || (text(item.albumId) && normalizedId(item.albumId) === normalizedId(album.id)))
  )
}

/** Proves the rare case where a full release stores the single and album versions under opposite labels. */
export async function findVersionPair(
  recording: Recording,
  album: NonNullable<ReturnType<typeof matchAlbum>>,
  upc: string,
  items: Row[],
  request: RequestJson,
): Promise<string | null> {
  if (
    recording.compilation ||
    recording.videos.length ||
    !recording.canVerifyEdition ||
    !recording.canCheckUpc ||
    recording.trackCount < 2 ||
    recording.trackCount > 50 ||
    recording.audio.length !== recording.trackCount ||
    album.released !== recording.released ||
    !UUID.test(album.id) ||
    !UUID.test(album.artist.id) ||
    !text(album.artist.name) ||
    !recording.artists.has(album.artist.name) ||
    barcode(album) !== upc ||
    !items.length ||
    items.length !== recording.audio.length
  )
    return null

  const apple = recording.audio
  if (
    !apple.every(
      (track) =>
        isAppleTrack(track) &&
        track.collectionId === recording.jp.collectionId &&
        track.artistId === recording.jp.artistId,
    ) ||
    new Set(apple.map((track) => track.trackId)).size !== apple.length
  )
    return null

  const requestedTitle = strict(recording.jp.trackName)
  const base = requestedTitle
  const parsedRequestedTitle = annotation(base)
  if (!base || parsedRequestedTitle.note || parsedRequestedTitle.base !== base) return null
  const plainApple = apple.filter((track) => strict(track.trackName) === base)
  const albumApple = apple.filter((track) => strict(track.trackName) === `${base} (album version)`)
  const plainTrack = plainApple[0]
  const albumTrack = albumApple[0]
  if (
    plainApple.length !== 1 ||
    albumApple.length !== 1 ||
    !plainTrack ||
    !albumTrack ||
    [plainTrack, albumTrack].some((track) => strict(track.artistName) !== strict(recording.jp.artistName)) ||
    Math.abs(plainTrack.trackTimeMillis - albumTrack.trackTimeMillis) <= 2 * DURATION_TOLERANCE_MS
  )
    return null
  for (const track of apple) {
    const parsed = annotation(track.trackName)
    if (parsed.base === base && parsed.note !== '' && parsed.note !== 'album version') return null
  }

  if (
    items.length !==
      new Set(items.filter((item) => text(item.id)).map((item) => normalizedId(item.id as string))).size ||
    items.length !== new Set(items.map((item) => item.href)).size ||
    items.length !== new Set(items.map((item) => item.isrc)).size ||
    !items.every((item) => validTrack(item, album))
  )
    return null
  const targetStem = items.filter((item) => annotation(item.trackTitle as string).base === base)
  const reccoPlain = targetStem.filter((item) => annotation(item.trackTitle as string).note === '')
  const reccoSingle = targetStem.filter((item) => annotation(item.trackTitle as string).note === 'single version')
  if (
    targetStem.length !== 2 ||
    reccoPlain.length !== 1 ||
    reccoSingle.length !== 1 ||
    (reccoPlain[0]?.durationMs as number) !== albumApple[0]?.trackTimeMillis ||
    (reccoSingle[0]?.durationMs as number) !== plainApple[0]?.trackTimeMillis
  )
    return null

  const usedApple = new Set<number>()
  let supportingTitleMatches = 0
  let otherTrackCount = 0
  for (const item of items) {
    const duration = item.durationMs as number
    const exact = apple.filter((track) => Math.abs(track.trackTimeMillis - duration) <= 1)
    const competing = apple.filter((track) => Math.abs(track.trackTimeMillis - duration) <= DURATION_TOLERANCE_MS)
    const exactTrack = exact[0]
    if (!exactTrack || exact.length !== 1 || competing.length !== 1 || usedApple.has(exactTrack.trackId)) return null
    const track = exactTrack
    usedApple.add(track.trackId)
    if (track.trackId === plainApple[0]?.trackId) {
      if (item !== reccoSingle[0]) return null
    } else if (track.trackId === albumApple[0]?.trackId) {
      if (item !== reccoPlain[0]) return null
    } else {
      otherTrackCount++
      if (sameAnnotatedTitle(item.trackTitle as string, track.trackName)) supportingTitleMatches++
    }
  }
  const requiredTitleMatches = Math.floor(otherTrackCount / 2) + 1
  if (otherTrackCount === 0 || usedApple.size !== apple.length || supportingTitleMatches < requiredTitleMatches)
    return null

  if ((request.remaining?.() ?? 0) < 1) return null
  const candidateId = reccoSingle[0]?.id as string
  request.onBackgroundProof?.()
  if (!(await confirmTrackAlbum(recording, album, upc, candidateId, request))) return null
  return reccoSingle[0]?.href as string
}
