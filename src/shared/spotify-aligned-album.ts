import { safeSpotifyTrackUrl } from './links'
import {
  type Candidate,
  DURATION_TOLERANCE_MS,
  day,
  isRow,
  jpAvailable,
  matchTrackIdentity,
  positive,
  type Recording,
  type Row,
  sameCandidate,
  strict,
  text,
  UUID,
} from './spotify-catalog'
import { sameRegionalArtist } from './spotify-regional-recording'

export function alignedCandidates(items: Row[], recording: Recording): Candidate[] | null {
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount < 10 ||
    recording.trackCount > 50 ||
    !recording.audio.every(
      (track) =>
        track.artistId === recording.jp.artistId && strict(track.artistName) === strict(recording.jp.artistName),
    )
  )
    return null
  const all: Candidate[] = []
  for (const row of items) {
    if (
      !text(row.trackTitle) ||
      strict(row.trackTitle) !== strict(recording.jp.trackName) ||
      !Array.isArray(row.artists) ||
      !isRow(row.artists[0]) ||
      !text(row.artists[0].name) ||
      !recording.artists.has(strict(row.artists[0].name))
    )
      continue
    const candidate = matchTrackIdentity(row, recording)
    if (!candidate || !sameRegionalArtist(candidate.artist, candidate.artist)) return null
    const delta = Math.abs(candidate.duration - recording.jp.trackTimeMillis)
    if (
      delta <= DURATION_TOLERANCE_MS ||
      (delta > 4000 && (delta < 10000 || delta < recording.jp.trackTimeMillis * 0.05))
    )
      return null
    all.push(candidate)
  }
  const candidates = all.filter((candidate) => Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 4000)
  const first = candidates[0]
  if (
    !first ||
    candidates.length < 2 ||
    all.length > 25 ||
    new Set(all.map((c) => c.id)).size !== all.length ||
    new Set(all.map((c) => c.url)).size !== all.length ||
    !all.every(
      (c) =>
        sameRegionalArtist(c.artist, first.artist) &&
        (Math.abs(c.duration - recording.jp.trackTimeMillis) <= 4000 ? c.isrc === first.isrc : c.isrc !== first.isrc),
    )
  )
    return null
  return candidates
}
export function sameAlignedCandidates(a: Candidate[], b: Candidate[]) {
  return (
    a.length === b.length &&
    a.every((candidate) =>
      b.some((other) => sameCandidate(candidate, other) && sameRegionalArtist(candidate.artist, other.artist)),
    )
  )
}
export function alignedUpcConsistent(recording: Recording, upc: string) {
  const value = recording.collection.upc ?? recording.collection.ean
  return (
    value == null ||
    (typeof value === 'string' &&
      /^\d{8}$|^\d{12,14}$/u.test(value) &&
      value.padStart(14, '0') === upc.padStart(14, '0'))
  )
}
export function alignedPlan(candidates: Candidate[], recording: Recording) {
  const ordered = [...candidates].sort(
    (a, b) => Math.abs(a.duration - recording.jp.trackTimeMillis) - Math.abs(b.duration - recording.jp.trackTimeMillis),
  )
  const nearest = ordered[0]
  const second = ordered[1]
  if (!nearest || !second) return null
  const distance = Math.abs(nearest.duration - recording.jp.trackTimeMillis)
  if (distance > 2000) return null
  if (Math.abs(second.duration - recording.jp.trackTimeMillis) !== distance)
    return { mode: 'nearest' as const, candidate: nearest }
  if (!candidates.every((candidate) => candidate.duration === nearest.duration)) return null
  const names = [recording.jp.collectionName, recording.collection.collectionName].filter(text)
  const queries = names.flatMap((name) => {
    if (typeof name !== 'string') return []
    const match = /^([A-Za-z][A-Za-z0-9 .&'-]*)\s*\(([\p{Script=Katakana}\p{Script=Hiragana}ー ]+)\)$/u.exec(
      name.normalize('NFKC').trim(),
    )
    return match?.[1] && match[2] && [...match[1].trim()].length >= 5 ? [match[1].trim()] : []
  })
  const query = queries[0]
  if (!query || new Set(queries.map(strict)).size !== 1) return null
  return { mode: 'reading' as const, query }
}
export function alignedAlbum(row: Row, recording: Recording, candidate: Candidate, query?: string) {
  if (
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.name) ||
    row.totalTracks !== recording.trackCount ||
    !jpAvailable(row.availableCountries) ||
    row.releaseDateFormat !== 'day' ||
    day(row.releaseDate) !== recording.released ||
    !Array.isArray(row.artists) ||
    row.artists.length !== 1 ||
    !isRow(row.artists[0])
  )
    return false
  const artist = row.artists[0]
  if (
    !text(artist.id) ||
    !text(artist.name) ||
    !sameRegionalArtist(
      {
        id: artist.id as string,
        name: strict(artist.name as string),
        rawName: artist.name as string,
        href: text(artist.href) ? (artist.href as string) : null,
      },
      candidate.artist,
    )
  )
    return false
  if (!query) return recording.albums.has(strict(row.name))
  const name = strict(row.name).replace(/〜/gu, '~')
  const prefix = strict(query)
  if (!name.startsWith(prefix)) return false
  return /^\s*~\s*[^~]+(?:~)?$/u.test(name.slice(prefix.length))
}
const sideTitle = (name: string) =>
  strict(name)
    .replace(/〜/gu, '~')
    .replace(/[・\s]+/gu, ' ')
export function alignedRoster(items: Row[], recording: Recording, candidates: Candidate[], albumId: string) {
  const first = candidates[0]
  if (
    !first ||
    items.length !== recording.trackCount ||
    new Set(items.map((r) => r.id)).size !== items.length ||
    new Set(items.map((r) => r.href)).size !== items.length ||
    new Set(items.map((r) => r.isrc)).size !== items.length
  )
    return null
  const used = new Set<number>()
  let target: string | null = null
  for (const row of items) {
    if (
      !text(row.id) ||
      !UUID.test(row.id) ||
      !text(row.href) ||
      safeSpotifyTrackUrl(row.href) !== row.href ||
      !text(row.isrc) ||
      !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(row.isrc) ||
      !text(row.trackTitle) ||
      !positive(row.durationMs) ||
      !jpAvailable(row.availableCountries) ||
      (row.reccoAlbumId !== undefined && row.reccoAlbumId !== albumId) ||
      !Array.isArray(row.artists) ||
      row.artists.length !== 1 ||
      !isRow(row.artists[0]) ||
      !text(row.artists[0].id) ||
      !text(row.artists[0].name) ||
      !sameRegionalArtist(
        {
          id: row.artists[0].id as string,
          name: strict(row.artists[0].name as string),
          rawName: row.artists[0].name as string,
          href: text(row.artists[0].href) ? (row.artists[0].href as string) : null,
        },
        first.artist,
      )
    )
      return null
    const possible = recording.audio.filter((track) => {
      const isTarget = track.trackId === recording.jp.trackId
      const titleMatches = isTarget
        ? strict(track.trackName) === strict(row.trackTitle as string)
        : sideTitle(track.trackName) === sideTitle(row.trackTitle as string)
      const tolerance = isTarget ? 2000 : Math.min(4000, track.trackTimeMillis * 0.02)
      return titleMatches && Math.abs(track.trackTimeMillis - (row.durationMs as number)) <= tolerance
    })
    const track = possible[0]
    if (possible.length !== 1 || !track || used.has(track.trackId)) return null
    used.add(track.trackId)
    if (track.trackId !== recording.jp.trackId) continue
    const match = candidates.find(
      (c) => c.id === row.id && c.url === row.href && c.isrc === row.isrc && c.duration === row.durationMs,
    )
    if (!match) return null
    target = match.url
  }
  return target
}
