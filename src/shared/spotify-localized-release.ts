import { safeSpotifyTrackUrl } from './links'
import {
  type Candidate,
  isRow,
  jpAvailable,
  matchTrack,
  type Recording,
  type Row,
  strict,
  text,
  UUID,
} from './spotify-catalog'

function validHref(value: unknown): value is string {
  return text(value) && /^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/u.test(value)
}
export function localizedSearchCandidate(row: unknown, recording: Recording): Candidate | null {
  if (
    !isRow(row) ||
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount < 3 ||
    recording.trackCount > 50 ||
    (recording.aliasArtist && strict(recording.aliasArtist) !== strict(recording.jp.artistName)) ||
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(recording.jp.artistName) ||
    !text(row.trackTitle) ||
    strict(row.trackTitle) !== strict(recording.jp.trackName) ||
    !jpAvailable(row.availableCountries) ||
    !Array.isArray(row.artists) ||
    row.artists.length !== 1 ||
    !isRow(row.artists[0]) ||
    !text(row.artists[0].name) ||
    !/^[\p{Script=Latin}\p{Number} .&'-]+$/u.test(row.artists[0].name) ||
    strict(row.artists[0].name) === strict(recording.jp.artistName) ||
    (row.artists[0].href != null && !validHref(row.artists[0].href))
  )
    return null
  const alternate = { ...recording, artists: new Set([strict(row.artists[0].name)]) }
  const candidate = matchTrack(row, alternate)
  return candidate && Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 1 ? candidate : null
}
function featureGuest(appleTitle: string, spotifyTitle: string) {
  if (strict(appleTitle) !== strict(spotifyTitle)) return null
  const match = /^(.*?)\s+feat\.\s+(.+)$/iu.exec(appleTitle)
  return match?.[1] && match[2] ? match[2].trim() : null
}
export function verifyLocalizedRoster(
  items: Row[],
  recording: Recording,
  candidate: Candidate,
  albumId: string,
  artistHref: string | null,
) {
  if (
    items.length !== recording.trackCount ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => item.href)).size !== items.length ||
    new Set(items.map((item) => item.isrc)).size !== items.length
  )
    return null
  const used = new Set<number>()
  let result: string | null = null
  let expectedHref = artistHref
  for (const item of items) {
    if (
      !text(item.id) ||
      !UUID.test(item.id) ||
      !text(item.href) ||
      safeSpotifyTrackUrl(item.href) !== item.href ||
      !text(item.isrc) ||
      !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(item.isrc) ||
      !text(item.trackTitle) ||
      !Number.isSafeInteger(item.durationMs) ||
      (item.durationMs as number) <= 0 ||
      !jpAvailable(item.availableCountries) ||
      (item.reccoAlbumId !== undefined && item.reccoAlbumId !== albumId) ||
      !Array.isArray(item.artists) ||
      !item.artists.length ||
      !isRow(item.artists[0]) ||
      !text(item.artists[0].id) ||
      !UUID.test(item.artists[0].id) ||
      !text(item.artists[0].name) ||
      item.artists[0].id !== candidate.artist.id ||
      strict(item.artists[0].name) !== candidate.artist.name ||
      (artistHref && item.artists[0].href !== artistHref) ||
      (item.artists[0].href != null && !validHref(item.artists[0].href))
    )
      return null
    for (const credit of item.artists) {
      if (
        !isRow(credit) ||
        !text(credit.id) ||
        !UUID.test(credit.id) ||
        !text(credit.name) ||
        (credit.href != null && !validHref(credit.href))
      )
        return null
    }
    const possible = recording.audio.filter(
      (track) =>
        strict(track.trackName) === strict(item.trackTitle as string) &&
        Math.abs(track.trackTimeMillis - (item.durationMs as number)) <= 1,
    )
    const apple = possible[0]
    if (possible.length !== 1 || !apple || used.has(apple.trackId)) return null
    if (apple.artistId !== recording.jp.artistId || strict(apple.artistName) !== strict(recording.jp.artistName))
      return null
    const primaryHref = text(item.artists[0].href) ? item.artists[0].href : null
    if (expectedHref && primaryHref !== expectedHref) return null
    if (primaryHref) expectedHref = primaryHref
    used.add(apple.trackId)
    const guest = featureGuest(apple.trackName, item.trackTitle as string)
    if (guest) {
      const guestArtist = item.artists[1]
      if (
        item.artists.length !== 2 ||
        !isRow(guestArtist) ||
        !text(guestArtist.name) ||
        guestArtist.id === candidate.artist.id ||
        strict(guestArtist.name) !== strict(guest)
      )
        return null
    } else if (item.artists.length !== 1) return null
    if (apple.trackId !== recording.jp.trackId) continue
    if (
      item.id !== candidate.id ||
      item.href !== candidate.url ||
      item.isrc !== candidate.isrc ||
      item.durationMs !== candidate.duration ||
      (!guest && item.artists.length !== 1)
    )
      return null
    result = candidate.url
  }
  return result
}
