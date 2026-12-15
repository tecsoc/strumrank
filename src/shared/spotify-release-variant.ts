import { safeSpotifyTrackUrl } from './links'
import {
  type AppleTrack,
  type Candidate,
  isRow,
  jpAvailable,
  matchTrackIdentity,
  positive,
  type Recording,
  type Row,
  strict,
  text,
  UUID,
} from './spotify-catalog'
import { sameRegionalArtist } from './spotify-regional-recording'

const fold = (value: string) => strict(value).replace(/\s/gu, '')
export type Variant = { kind: 'double' | 'off'; main: AppleTrack[]; label: string; type?: string }
export function releaseVariant(recording: Recording): Variant | null {
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    !text(recording.jp.collectionName) ||
    recording.trackCount > 50
  )
    return null
  // Type 表記を囲む一組の括弧だけを外す。
  const name = fold(recording.jp.collectionName).replace(/^(.*)\((<(?:通常盤)?type-[a-z0-9]+>)\)-ep$/u, '$1$2-ep')
  const double = /^(.*?)<通常盤>-single$/u.exec(name)
  const off = /^(.*?)<(?:通常盤)?(type-[a-z0-9]+)>-ep$/u.exec(name)
  if (
    (!double && !off) ||
    (double && recording.trackCount !== 2) ||
    (off && (recording.trackCount < 4 || recording.trackCount % 2 !== 0))
  )
    return null
  const ordered = [...recording.audio].sort(
    (a, b) => Number(a.discNumber) - Number(b.discNumber) || Number(a.trackNumber) - Number(b.trackNumber),
  )
  if (
    !ordered.every(
      (track, i) =>
        track.discNumber === 1 &&
        track.trackNumber === i + 1 &&
        track.artistId === recording.jp.artistId &&
        fold(track.artistName) === fold(recording.jp.artistName),
    )
  )
    return null
  const main = ordered.slice(0, double ? 2 : ordered.length / 2)
  const first = main[0]
  const label = (double ?? off)?.[1]
  if (
    !first ||
    !label ||
    label !== fold(first.trackName) ||
    !main.some((track) => track.trackId === recording.jp.trackId) ||
    new Set(main.map((track) => fold(track.trackName))).size !== main.length
  )
    return null
  if (
    off &&
    !ordered.slice(main.length).every((track, i) => {
      const mainTrack = main[i]
      if (!mainTrack) return false
      const base = fold(mainTrack.trackName).replace(/\(歌:[^()]+\)$/u, '')
      return fold(track.trackName) === `${base}(offvocalver.)`
    })
  )
    return null
  return { kind: double ? 'double' : 'off', main, label: first.trackName, type: off?.[2] }
}
export function variantCandidates(items: Row[], recording: Recording, variant: Variant): Candidate[] | null {
  const found = new Map<string, Candidate>()
  for (const row of items) {
    if (
      !text(row.trackTitle) ||
      fold(row.trackTitle) !== fold(recording.jp.trackName) ||
      !Array.isArray(row.artists) ||
      row.artists.length !== 1 ||
      !isRow(row.artists[0]) ||
      !text(row.artists[0].name) ||
      !recording.artists.has(strict(row.artists[0].name))
    )
      continue
    const match = matchTrackIdentity(row, { ...recording, titles: new Set([strict(row.trackTitle)]) })
    if (!match || !sameRegionalArtist(match.artist, match.artist)) return null
    if (variant.kind === 'double' && Math.abs(match.duration - recording.jp.trackTimeMillis) > 2000) return null
    const previous = found.get(match.id)
    if (
      previous &&
      (previous.url !== match.url ||
        previous.isrc !== match.isrc ||
        previous.duration !== match.duration ||
        !sameRegionalArtist(previous.artist, match.artist))
    )
      return null
    found.set(match.id, match)
  }
  const candidates = [...found.values()]
  const first = candidates[0]
  if (
    !first ||
    candidates.length > 25 ||
    new Set(candidates.map((c) => c.url)).size !== candidates.length ||
    !candidates.every((c) => c.isrc === first.isrc && sameRegionalArtist(c.artist, first.artist))
  )
    return null
  return candidates
}
export function variantAlbumMatches(row: Row, _recording: Recording, variant: Variant, candidate: Candidate) {
  if (
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.name) ||
    row.totalTracks !== variant.main.length ||
    !jpAvailable(row.availableCountries) ||
    row.releaseDateFormat !== 'day' ||
    !Array.isArray(row.artists) ||
    row.artists.length !== 1 ||
    !isRow(row.artists[0]) ||
    !text(row.artists[0].id) ||
    !text(row.artists[0].name)
  )
    return false
  const artist = row.artists[0]
  if (
    !sameRegionalArtist(
      {
        id: artist.id as string,
        name: strict(artist.name as string),
        rawName: artist.name as string,
        href: text(artist.href) ? artist.href : null,
      },
      candidate.artist,
    )
  )
    return false
  const name = fold(row.name).replace(variant.kind === 'double' ? /-single$/u : /-ep$/u, '')
  if (variant.kind === 'double') return name === variant.main.map((track) => fold(track.trackName)).join('/')
  return name === `${fold(variant.label)}<${variant.type}>` || name === `${fold(variant.label)}<通常盤${variant.type}>`
}
export function variantRoster(
  items: Row[],
  recording: Recording,
  variant: Variant,
  candidates: Candidate[],
  firstIds: Set<string>,
  albumId: string,
) {
  const first = candidates[0]
  if (
    !first ||
    items.length !== variant.main.length ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => item.href)).size !== items.length ||
    new Set(items.map((item) => item.isrc)).size !== items.length
  )
    return null
  const used = new Set<number>()
  let target: string | null = null
  for (const item of items) {
    if (
      !text(item.id) ||
      !UUID.test(item.id) ||
      !text(item.href) ||
      safeSpotifyTrackUrl(item.href) !== item.href ||
      !text(item.isrc) ||
      !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(item.isrc) ||
      !text(item.trackTitle) ||
      !positive(item.durationMs) ||
      !jpAvailable(item.availableCountries) ||
      (item.reccoAlbumId !== undefined && item.reccoAlbumId !== albumId) ||
      !Array.isArray(item.artists) ||
      item.artists.length !== 1 ||
      !isRow(item.artists[0]) ||
      !text(item.artists[0].id) ||
      !text(item.artists[0].name)
    )
      return null
    const artist = item.artists[0]
    if (
      !sameRegionalArtist(
        {
          id: artist.id as string,
          name: strict(artist.name as string),
          rawName: artist.name as string,
          href: text(artist.href) ? artist.href : null,
        },
        first.artist,
      )
    )
      return null
    const possible = variant.main.filter((track) => {
      if (fold(track.trackName) !== fold(item.trackTitle as string)) return false
      const tolerance =
        track.trackId === recording.jp.trackId
          ? variant.kind === 'double'
            ? 1500
            : 2000
          : variant.kind === 'double'
            ? 1
            : Math.min(4000, track.trackTimeMillis * 0.015)
      return Math.abs(track.trackTimeMillis - (item.durationMs as number)) <= tolerance
    })
    const track = possible[0]
    if (possible.length !== 1 || !track || used.has(track.trackId)) return null
    used.add(track.trackId)
    if (track.trackId !== recording.jp.trackId) continue
    const candidate = candidates.find(
      (c) =>
        c.id === item.id &&
        c.url === item.href &&
        c.isrc === item.isrc &&
        c.duration === item.durationMs &&
        fold(c.title) === fold(item.trackTitle as string),
    )
    if (!candidate || !firstIds.has(candidate.id)) return null
    target = candidate.url
  }
  return target
}
