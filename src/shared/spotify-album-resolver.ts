import { safeSpotifyTrackUrl } from './links'
import { alignedAlbum, alignedPlan, alignedRoster, alignedUpcConsistent } from './spotify-aligned-album'
import {
  type AppleTrack,
  barcode,
  type Candidate,
  DURATION_TOLERANCE_MS,
  day,
  isAppleTrack,
  isRow,
  isVerifiedArtistEdition,
  jpAvailable,
  lookupJapan,
  matchAlbum,
  matchArtistEditionAlbum,
  matchTrack,
  matchTrackForTiming,
  matchTrackFromRelease,
  originalReleaseLabel,
  positive,
  type Recording,
  type RequestJson,
  type Row,
  sameCandidate,
  strict,
  text,
  trackSearchUrl,
  UUID,
} from './spotify-catalog'
import { duetCandidate, duetCredits, matchesDuetRoster } from './spotify-duet'
import { verifyLocalizedRoster } from './spotify-localized-release'
import { type RegionalEvidence, sameRegionalArtist } from './spotify-regional-recording'
import { type Variant, variantAlbumMatches, variantRoster } from './spotify-release-variant'
import { confirmTrackAlbum } from './spotify-track-album'
import { findVersionPair } from './spotify-version-pair'

type Album = NonNullable<ReturnType<typeof matchAlbum>>
type Release = {
  album: Album
  upc: string
  candidate?: Candidate
  artistEdition?: boolean
}
function singlePage(value: unknown) {
  if (
    !isRow(value) ||
    value.totalPages !== 1 ||
    !Array.isArray(value.content) ||
    !value.content.every(isRow) ||
    (value.page !== undefined && value.page !== 0) ||
    (value.number !== undefined && value.number !== 0)
  )
    return []
  return value.content
}
async function searchAlbums(recording: Recording, request: RequestJson, searchTerm?: string) {
  const term = searchTerm ?? [...recording.albums].find((name) => [...name].length >= 3)
  if (!term) return []
  const url = new URL('https://api.reccobeats.com/v1/album/search')
  url.search = new URLSearchParams({ searchText: term, size: '25' }).toString()
  return singlePage(await request(url))
}
async function requestAlbums(recording: Recording, request: RequestJson, searchTerm?: string) {
  const term = searchTerm ?? [...recording.albums].find((name) => [...name].length >= 3)
  if (!term) return null
  const url = new URL('https://api.reccobeats.com/v1/album/search')
  url.search = new URLSearchParams({ searchText: term, size: '25' }).toString()
  return await request(url)
}
function sameSong(a: AppleTrack, b: AppleTrack) {
  return (
    a.trackId === b.trackId &&
    a.artistId === b.artistId &&
    a.trackTimeMillis === b.trackTimeMillis &&
    strict(a.trackName) === strict(b.trackName) &&
    strict(a.artistName) === strict(b.artistName) &&
    a.discNumber === b.discNumber &&
    a.trackNumber === b.trackNumber
  )
}
function suppliedAppleBarcodeMatches(row: Row, expected: string) {
  if (row.upc == null && row.ean == null) return true
  const actual = barcode(row)
  return !!actual && actual.padStart(14, '0') === expected.padStart(14, '0')
}
// 商品コードを Apple で引き直す。曲名だけでは同じシングルの別版を識別できない。
function matchesAppleRelease(rows: Row[], recording: Recording, upc: string) {
  const { collection, audio, jp, released } = recording
  const collections = rows.filter((row) => row.wrapperType === 'collection')
  const album = collections[0]
  if (
    !album ||
    collections.length !== 1 ||
    !positive(album.trackCount) ||
    !text(album.collectionName) ||
    !text(collection.collectionName) ||
    strict(album.collectionName) !== strict(collection.collectionName) ||
    !suppliedAppleBarcodeMatches(collection, upc) ||
    !suppliedAppleBarcodeMatches(album, upc) ||
    album.collectionId !== jp.collectionId ||
    album.artistId !== collection.artistId ||
    album.trackCount !== collection.trackCount ||
    day(album.releaseDate) !== released ||
    rows.length !== album.trackCount + 1
  )
    return false
  const videos = rows.filter((row) => row.wrapperType === 'track' && row.kind === 'music-video')
  if (
    videos.length !== recording.videos.length ||
    new Set(videos.map((video) => video.trackId)).size !== videos.length ||
    !recording.videos.every((video) =>
      videos.some(
        (row) =>
          row.collectionId === jp.collectionId &&
          row.trackId === video.trackId &&
          row.trackName === video.trackName &&
          row.discNumber === video.discNumber &&
          row.trackNumber === video.trackNumber,
      ),
    )
  )
    return false
  const tracks = rows.filter((row) => row.wrapperType === 'track' && row.kind !== 'music-video')
  return (
    tracks.length === audio.length &&
    new Set(tracks.map((t) => t.trackId)).size === tracks.length &&
    new Set(
      tracks
        .filter((t) => positive(t.trackNumber) && positive(t.discNumber))
        .map((t) => `${t.discNumber}:${t.trackNumber}`),
    ).size === tracks.filter((t) => positive(t.trackNumber) && positive(t.discNumber)).length &&
    tracks.every(
      (t) => isAppleTrack(t) && t.collectionId === jp.collectionId && audio.some((original) => sameSong(t, original)),
    )
  )
}
function appleSingleRows(rows: Row[], recording: Recording, upc: string) {
  if (
    !recording.canVerifyEdition ||
    !recording.canCheckUpc ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount !== 1 ||
    rows.length >= 200 ||
    !isAppleTrack(recording.jp)
  )
    return null
  const collections = rows.filter((row) => row.wrapperType === 'collection')
  if (
    collections.length !== 2 ||
    new Set(collections.map((row) => row.collectionId)).size !== 2 ||
    rows.some((row) => row.wrapperType !== 'collection' && row.wrapperType !== 'track')
  )
    return null
  const target = collections.find((row) => row.collectionId === recording.jp.collectionId)
  const other = collections.find((row) => row !== target)
  const otherDay = day(other?.releaseDate)
  if (
    !target ||
    !other ||
    !positive(target.collectionId) ||
    !positive(other.collectionId) ||
    target.collectionId === other.collectionId ||
    !positive(target.artistId) ||
    target.artistId !== recording.jp.artistId ||
    !positive(target.trackCount) ||
    target.trackCount !== 1 ||
    !text(target.collectionName) ||
    !text(recording.collection.collectionName) ||
    strict(target.collectionName) !== strict(recording.collection.collectionName) ||
    !text(target.artistName) ||
    strict(target.artistName) !== strict(recording.jp.artistName) ||
    !suppliedAppleBarcodeMatches(target, upc) ||
    !suppliedAppleBarcodeMatches(recording.collection, upc) ||
    day(target.releaseDate) !== recording.released ||
    !positive(other.artistId) ||
    other.artistId !== target.artistId ||
    !positive(other.trackCount) ||
    other.trackCount <= 1 ||
    !text(other.collectionName) ||
    !text(other.artistName) ||
    strict(other.artistName) !== strict(recording.jp.artistName) ||
    otherDay === null ||
    otherDay <= recording.released ||
    !suppliedAppleBarcodeMatches(other, upc)
  )
    return null
  const targetTracks = rows.filter((row) => row.wrapperType === 'track' && row.collectionId === target.collectionId)
  const otherTracks = rows.filter((row) => row.wrapperType === 'track' && row.collectionId === other.collectionId)
  if (
    targetTracks.length !== 1 ||
    otherTracks.length !== other.trackCount ||
    rows.some(
      (row) =>
        row.wrapperType === 'track' &&
        row.collectionId !== target.collectionId &&
        row.collectionId !== other.collectionId,
    )
  )
    return null
  const track = targetTracks[0]
  if (!track) return null
  const positions = new Map<number, number[]>()
  for (const row of otherTracks) {
    if (!positive(row.discNumber) || !positive(row.trackNumber)) return null
    positions.set(row.discNumber, [...(positions.get(row.discNumber) ?? []), row.trackNumber])
  }
  const discs = [...positions.keys()].sort((a, b) => a - b)
  if (
    !discs.length ||
    discs.some((disc, index) => disc !== index + 1) ||
    [...positions.values()].some((numbers) =>
      numbers.sort((a, b) => a - b).some((number, index) => number !== index + 1),
    )
  )
    return null
  if (
    !isAppleTrack(track) ||
    track.kind === 'music-video' ||
    track.trackId !== recording.jp.trackId ||
    track.artistId !== recording.jp.artistId ||
    track.discNumber !== 1 ||
    track.trackNumber !== 1 ||
    track.trackTimeMillis !== recording.jp.trackTimeMillis ||
    strict(track.trackName) !== strict(recording.jp.trackName) ||
    strict(track.artistName) !== strict(recording.jp.artistName) ||
    day(track.releaseDate) !== recording.released ||
    track.collectionName !== target.collectionName ||
    !otherTracks.every(
      (row) =>
        isAppleTrack(row) &&
        row.kind !== 'music-video' &&
        row.artistId === target.artistId &&
        row.collectionName === other.collectionName &&
        row.trackCount === other.trackCount &&
        day(row.releaseDate) !== null &&
        positive(row.discNumber) &&
        positive(row.trackNumber),
    ) ||
    new Set(otherTracks.map((row) => `${row.discNumber}:${row.trackNumber}`)).size !== otherTracks.length ||
    new Set(rows.filter((row) => row.wrapperType === 'track').map((row) => row.trackId)).size !==
      targetTracks.length + otherTracks.length
  )
    return null
  const isolated = [target, track]
  return matchesAppleRelease(isolated, recording, upc) ? isolated : null
}

// 対象曲以外の「- Instrumental」と「(Instrumental)」は表記のみを揃え、版名は残す。
const sideTitle = (name: string) =>
  strict(name).replace(/\s*(?:-\s*instrumental|\(instrumental\))$/u, ' (instrumental)')
function editionTitle(name: string) {
  const normalized = strict(name)
  const parenthesized = /^(.*) \(([^()]+)\)$/u.exec(normalized)
  if (parenthesized?.[1] && parenthesized[2]) return [parenthesized[1], parenthesized[2]]
  const separator = normalized.lastIndexOf(' - ')
  if (separator > 0 && separator + 3 < normalized.length)
    return [normalized.slice(0, separator), normalized.slice(separator + 3)]
  return null
}
function matchesOtherTrack(
  item: Row,
  title: string,
  apple: AppleTrack,
  recording: Recording,
  barcodeMatched: boolean,
  candidate?: Candidate,
) {
  if (sideTitle(title) === sideTitle(apple.trackName)) return true
  // 映像付きの元盤を UPC で確認した場合だけ、他曲の明示的な注記を照合する。
  const credits = item.artists
  if (
    barcodeMatched &&
    recording.videos.length &&
    candidate &&
    apple.artistId === recording.jp.artistId &&
    positive(item.durationMs) &&
    Math.abs(item.durationMs - apple.trackTimeMillis) <= 1 &&
    jpAvailable(item.availableCountries) &&
    Array.isArray(credits) &&
    isRow(credits[0]) &&
    credits[0].id === candidate.artist.id &&
    text(credits[0].name) &&
    strict(credits[0].name) === candidate.artist.name
  ) {
    const original = strict(apple.trackName)
    const version = /^(.*) \(album version\)$/u.exec(original)
    if (version?.[1] && strict(title) === version[1] && credits.length === 1) return true
    const feature = /^(.*?) feat\. (.+) from (.+)$/u.exec(original)
    const guest = credits[1]
    if (
      feature?.[1] &&
      feature[2] &&
      feature[3] &&
      strict(title) === feature[1] &&
      credits.length === 2 &&
      isRow(guest) &&
      text(guest.id) &&
      UUID.test(guest.id) &&
      guest.id !== candidate.artist.id &&
      text(guest.name) &&
      strict(guest.name) !== candidate.artist.name &&
      (strict(guest.name) === feature[2] || strict(guest.name) === `${feature[2]} from ${feature[3]}`)
    )
      return true
  }
  if (barcodeMatched) {
    const spotifyEdition = editionTitle(title)
    const appleEdition = editionTitle(apple.trackName)
    if (
      spotifyEdition &&
      appleEdition &&
      spotifyEdition[0] === appleEdition[0] &&
      spotifyEdition[1] === appleEdition[1]
    )
      return true
  }
  // コンピ盤の日本未配信の別曲だけは、同じ歌手・完全に同じ長さの外国語表記を許す。
  const artists = item.artists
  return (
    recording.compilation &&
    text(item.availableCountries) &&
    /^[A-Z]{2}(?:,\s*[A-Z]{2})*$/.test(item.availableCountries) &&
    !jpAvailable(item.availableCountries) &&
    Array.isArray(artists) &&
    artists.length === 1 &&
    isRow(artists[0]) &&
    text(artists[0].name) &&
    strict(artists[0].name) === strict(apple.artistName) &&
    item.durationMs === apple.trackTimeMillis
  )
}
function latinFold(value: string) {
  return value
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
}
function sameEditionName(a: string, b: string) {
  return strict(latinFold(a)) === strict(latinFold(b))
}
function releaseAlbumNameMatches(name: string, recording: Recording) {
  if (text(recording.collection.collectionName) && sameEditionName(name, recording.collection.collectionName))
    return true
  if (recording.trackCount !== 2) return false
  const audio = recording.audio.filter(isAppleTrack)
  if (audio.length !== recording.audio.length) return false
  const titles = [...audio]
    .sort((a, b) => Number(a.discNumber) - Number(b.discNumber) || Number(a.trackNumber) - Number(b.trackNumber))
    .map((track) => strict(track.trackName))
  const actual = strict(name)
  return actual === titles.join('/')
}
function releaseAlbum(row: Row, recording: Recording, candidate: Candidate): Release | null {
  const releaseDay = day(row.releaseDate)
  if (
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.name) ||
    !releaseAlbumNameMatches(row.name, recording) ||
    !jpAvailable(row.availableCountries) ||
    row.totalTracks !== recording.trackCount ||
    row.releaseDateFormat !== 'day' ||
    releaseDay === null ||
    new Date(releaseDay).getUTCFullYear() !== new Date(recording.released).getUTCFullYear()
  )
    return null
  const artists = row.artists
  const artist = Array.isArray(artists) && artists.length === 1 && isRow(artists[0]) ? artists[0] : null
  if (
    !artist ||
    artist.id !== candidate.artist.id ||
    !text(artist.name) ||
    strict(artist.name) !== candidate.artist.name
  )
    return null
  const upc = barcode(row)
  return upc
    ? {
        album: {
          id: row.id,
          artist: {
            id: artist.id,
            name: strict(artist.name),
            rawName: artist.name,
            href: text(artist.href) ? artist.href : null,
          },
          upc: row.upc,
          ean: row.ean,
          released: releaseDay,
        },
        upc,
      }
    : null
}
function sameCandidateSet(candidates: Candidate[], recording: Recording) {
  if (
    candidates.length < 1 ||
    candidates.length > 25 ||
    new Set(candidates.map((candidate) => candidate.id)).size !== candidates.length
  )
    return false
  const first = candidates[0]
  if (!first) return false
  return (
    candidates.every(
      (candidate) =>
        UUID.test(candidate.id) &&
        UUID.test(candidate.artist.id) &&
        text(candidate.artist.name) &&
        text(candidate.title) &&
        text(candidate.isrc) &&
        /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(candidate.isrc) &&
        safeSpotifyTrackUrl(candidate.url) === candidate.url &&
        positive(candidate.duration) &&
        Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= DURATION_TOLERANCE_MS,
    ) &&
    recording.artists.has(first.artist.name) &&
    strict(first.title) === strict(recording.jp.trackName) &&
    candidates.every(
      (candidate) =>
        candidate.artist.id === first.artist.id &&
        candidate.artist.name === first.artist.name &&
        candidate.isrc === first.isrc &&
        strict(candidate.title) === strict(first.title) &&
        Math.abs(candidate.duration - first.duration) <= DURATION_TOLERANCE_MS,
    )
  )
}
function titleFeature(value: string) {
  const normalized = strict(value)
  const match = /^(.*?)\s+\((?:feat\. |with )([^()]+)\)$/u.exec(normalized)
  return match && match[1] !== undefined && match[2] !== undefined
    ? { base: match[1], note: match[2] }
    : { base: normalized, note: '' }
}
function verifyOriginalRoster(items: Row[], recording: Recording, candidates: Candidate[], albumId: string) {
  if (
    items.length !== recording.trackCount ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => item.href)).size !== items.length ||
    new Set(items.map((item) => item.isrc)).size !== items.length
  )
    return null
  const candidate = candidates[0]
  if (!candidate) return null
  const used = new Set<number>()
  let target: Candidate | null = null
  let looseDurations = 0
  let targetTitles = 0
  for (const item of items) {
    if (
      !text(item.id) ||
      !UUID.test(item.id) ||
      !text(item.href) ||
      safeSpotifyTrackUrl(item.href) !== item.href ||
      !text(item.isrc) ||
      !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(item.isrc) ||
      !text(item.trackTitle) ||
      !positive(item.durationMs) ||
      !jpAvailable(item.availableCountries) ||
      (item.reccoAlbumId !== undefined && item.reccoAlbumId !== albumId)
    )
      return null
    const itemTitle = item.trackTitle as string
    const itemDuration = item.durationMs as number
    const credits = item.artists
    if (
      !Array.isArray(credits) ||
      !isRow(credits[0]) ||
      credits[0].id !== candidate.artist.id ||
      !text(credits[0].id) ||
      !UUID.test(credits[0].id) ||
      !text(credits[0].name) ||
      strict(credits[0].name) !== candidate.artist.name ||
      !credits.every((credit) => isRow(credit) && text(credit.id) && UUID.test(credit.id) && text(credit.name))
    )
      return null
    // 対象曲は検索候補との完全一致を要求する。
    const targetMatch = matchTrack(item, recording)
    if (strict(itemTitle) === strict(recording.jp.trackName)) targetTitles++
    if (targetMatch) {
      if (target || !candidates.some((candidate) => sameCandidate(targetMatch, candidate))) return null
      target = targetMatch
      continue
    }
    // 対象曲は候補と完全一致。他曲は同一主歌手・一対一対応を必須にし、feat.注記だけ補正する。
    const itemFeature = titleFeature(itemTitle)
    const possible = recording.audio.filter((track) => {
      const appleFeature = titleFeature(track.trackName)
      const titleMatches =
        strict(track.trackName) === strict(itemTitle) ||
        (credits.length > 1 && appleFeature.base === itemFeature.base && (!appleFeature.note || !itemFeature.note))
      return (
        track.trackId !== recording.jp.trackId &&
        track.artistId === recording.jp.artistId &&
        titleMatches &&
        Math.abs(track.trackTimeMillis - itemDuration) < 2000 &&
        !used.has(track.trackId)
      )
    })
    const matched = possible[0]
    if (possible.length !== 1 || !matched) return null
    if (Math.abs(matched.trackTimeMillis - itemDuration) > DURATION_TOLERANCE_MS) looseDurations++
    if (looseDurations > 1) return null
    used.add(matched.trackId)
  }
  return target && targetTitles === 1 ? target.url : null
}
type ExactReleaseMode = 'from' | 'slash' | 'timing'
// 盤を一つに絞った後、Apple の逆引きと ReccoBeats の収録曲を確認する。
async function releaseEvidence(
  albumId: string,
  upc: string,
  request: RequestJson,
  accepts: (rows: Row[]) => boolean,
  parallel = true,
) {
  const roster = () => request(new URL(`https://api.reccobeats.com/v1/album/${albumId}/track?size=50`))
  if (parallel && (request.remaining?.() ?? 0) >= 2) {
    const results = await Promise.allSettled([lookupJapan(request, { upc }), roster()])
    const failed = results.find((result) => result.status === 'rejected')
    if (failed?.status === 'rejected') throw failed.reason
    const [rowsResult, dataResult] = results
    if (rowsResult?.status !== 'fulfilled' || dataResult?.status !== 'fulfilled') return null
    const rows = rowsResult.value
    const data = dataResult.value
    return accepts(rows) ? { rows, items: singlePage(data) } : null
  }
  const rows = await lookupJapan(request, { upc })
  if (!accepts(rows)) return null
  return { rows, items: singlePage(await roster()) }
}
// UPC を引き直した元盤だけを、全曲の歌手・曲名・長さの一対一対応で確認する。
async function verifyExactRelease(
  recording: Recording,
  album: Album,
  upc: string,
  request: RequestJson,
  mode: ExactReleaseMode,
  candidates: Candidate[] = [],
) {
  if (
    recording.trackCount < 3 ||
    recording.trackCount > 50 ||
    recording.compilation ||
    recording.videos.length ||
    !recording.audio.every(
      (track) =>
        track.artistId === recording.jp.artistId && strict(track.artistName) === strict(recording.jp.artistName),
    )
  )
    return null
  const evidence = await releaseEvidence(album.id, upc, request, (rows) => matchesAppleRelease(rows, recording, upc))
  if (!evidence) return null
  const { items } = evidence
  if (
    items.length !== recording.trackCount ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => item.href)).size !== items.length ||
    new Set(items.map((item) => item.isrc)).size !== items.length
  )
    return null
  const label = originalReleaseLabel(recording)
  if (mode === 'from' && !label) return null
  const used = new Set<number>()
  let target: Candidate | null = null
  for (const item of items) {
    const artists = item.artists
    if (
      !text(item.id) ||
      !UUID.test(item.id) ||
      !text(item.href) ||
      safeSpotifyTrackUrl(item.href) !== item.href ||
      !text(item.isrc) ||
      !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(item.isrc) ||
      !text(item.trackTitle) ||
      !positive(item.durationMs) ||
      !jpAvailable(item.availableCountries) ||
      (item.reccoAlbumId !== undefined && item.reccoAlbumId !== album.id) ||
      !Array.isArray(artists) ||
      artists.length !== 1 ||
      !isRow(artists[0]) ||
      artists[0].id !== album.artist.id ||
      !text(artists[0].name) ||
      strict(artists[0].name) !== album.artist.name
    )
      return null
    const possible = recording.audio.filter((track) => {
      const title = mode === 'from' ? `${track.trackName} - from「${label}」` : track.trackName
      const tolerance = mode === 'timing' ? (track.trackId === recording.jp.trackId ? 500 : 1500) : 1
      return (
        strict(item.trackTitle as string) === strict(title) &&
        Math.abs((item.durationMs as number) - track.trackTimeMillis) <= tolerance
      )
    })
    const apple = possible[0]
    if (possible.length !== 1 || !apple || used.has(apple.trackId)) return null
    used.add(apple.trackId)
    if (apple.trackId !== recording.jp.trackId) continue
    const alternate = { ...recording, artists: new Set([album.artist.name]) }
    const matchedTarget =
      mode === 'from'
        ? matchTrackFromRelease(item, recording)
        : mode === 'timing'
          ? matchTrackForTiming(item, recording)
          : matchTrack(item, alternate)
    if (
      !matchedTarget ||
      (candidates.length && !candidates.some((candidate) => sameCandidate(candidate, matchedTarget)))
    )
      return null
    target = matchedTarget
  }
  return target?.url ?? null
}

export async function findFromRelease(recording: Recording, candidate: Candidate, request: RequestJson) {
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.trackCount < 3 ||
    (request.remaining?.() ?? 0) < 3
  )
    return null
  const rows = singlePage(await request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`)))
  const albums = rows
    .map((row) => matchAlbum(row, recording, true))
    .filter(
      (album): album is Album =>
        !!album && album.artist.id === candidate.artist.id && album.artist.name === candidate.artist.name,
    )
  if (albums.length !== 1) return null
  const album = albums[0]
  if (!album) return null
  const upc = barcode(album)
  return upc ? verifyExactRelease(recording, album, upc, request, 'from', [candidate]) : null
}

export async function findTimedRelease(recording: Recording, candidates: Candidate[], request: RequestJson) {
  const label = originalReleaseLabel(recording)
  const first = candidates[0]
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.trackCount < 3 ||
    !label ||
    !text(recording.jp.collectionName) ||
    !/\s+-\s+(?:single|ep)$/iu.test(recording.jp.collectionName) ||
    strict(label) !== strict(recording.jp.trackName) ||
    !first ||
    candidates.length < 2 ||
    candidates.length > 25 ||
    (request.remaining?.() ?? 0) < 3 ||
    new Set(candidates.map((candidate) => candidate.id)).size !== candidates.length ||
    new Set(candidates.map((candidate) => candidate.url)).size !== candidates.length ||
    !candidates.every(
      (candidate) =>
        candidate.isrc === first.isrc &&
        candidate.artist.id === first.artist.id &&
        candidate.artist.name === first.artist.name &&
        strict(candidate.title) === strict(recording.jp.trackName) &&
        Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 2000,
    ) ||
    !candidates.some((candidate) => Math.abs(candidate.duration - recording.jp.trackTimeMillis) > DURATION_TOLERANCE_MS)
  )
    return null
  const albums = (await searchAlbums(recording, request, label))
    .filter((row) => text(row.name) && strict(row.name).replace(/\s+-\s+(?:single|ep)$/u, '') === strict(label))
    .map((row) => matchAlbum(row, recording, true))
    .filter(
      (album): album is Album =>
        !!album &&
        album.released === recording.released &&
        album.artist.id === first.artist.id &&
        album.artist.name === first.artist.name,
    )
  if (albums.length !== 1) return null
  const album = albums[0]
  if (!album) return null
  const upc = barcode(album)
  return upc ? verifyExactRelease(recording, album, upc, request, 'timing', candidates) : null
}

// 同じ録音コード・歌手で、Apple の再生時間から 1 ms 以内の候補が一意のときだけ盤を確認する。
function exactTiming(candidates: Candidate[], duration: number) {
  const first = candidates[0]
  if (
    !first ||
    new Set(candidates.map((candidate) => candidate.id)).size !== candidates.length ||
    new Set(candidates.map((candidate) => candidate.url)).size !== candidates.length ||
    !candidates.every(
      (candidate) =>
        candidate.isrc === first.isrc &&
        sameRegionalArtist(candidate.artist, first.artist) &&
        Math.abs(candidate.duration - duration) <= 250,
    )
  )
    return null
  const exact = candidates.filter((candidate) => Math.abs(candidate.duration - duration) <= 1)
  const candidate = exact[0]
  return exact.length === 1 && candidate ? candidate : null
}

// 主歌手を先に絞り込む。共演名の表記から複数ページの候補を推測しない。
export async function findDuet(recording: Recording, request: RequestJson) {
  const credits = duetCredits(recording)
  if (!credits) return undefined
  if ((request.remaining?.() ?? 0) < 4) return null
  const url = trackSearchUrl(recording.jp.trackName, credits.name)
  const rows = singlePage(await request(url))
  const candidates: Candidate[] = []
  let guest: Candidate['artist'] | undefined
  for (const row of rows) {
    if (!text(row.trackTitle) || strict(row.trackTitle) !== strict(recording.jp.trackName)) continue
    const found = duetCandidate(row, credits)
    if (!found || (guest && !sameRegionalArtist(guest, found.guest))) return null
    guest = found.guest
    candidates.push(found)
  }
  if (!guest) return null
  const candidate = exactTiming(candidates, recording.jp.trackTimeMillis)
  if (!candidate) return null
  const albums = (await trackAlbums(candidate, request)).filter((row) => {
    const album = matchAlbum(row, credits.primary)
    return album && album.released === recording.released && sameRegionalArtist(album.artist, candidate.artist)
  })
  const album = albums[0]
  if (albums.length !== 1 || !album || !text(album.id)) return null
  const upc = barcode(album)
  if (!upc) return null
  const proof = await releaseEvidence(album.id, upc, request, (apple) => matchesAppleRelease(apple, recording, upc))
  return proof && matchesDuetRoster(proof.items, credits, candidate, guest, album.id) ? candidate.url : null
}

// 同名の日本配信候補が複数ある場合、同日盤の UPC と収録曲を照合する。
async function proveNearbySingleCandidates(
  recording: Recording,
  rows: Row[],
  candidates: Candidate[],
  request: RequestJson,
  completeTrackSearch: boolean,
): Promise<string | null> {
  if (
    request.backgroundProof !== true ||
    !completeTrackSearch ||
    candidates.length < 2 ||
    candidates.length > 25 ||
    (request.remaining?.() ?? 0) < 4
  )
    return null
  const { jp } = recording
  const first = candidates[0]
  if (
    !first ||
    !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(first.isrc) ||
    !candidates.every(
      (item) =>
        item.isrc === first.isrc &&
        sameRegionalArtist(item.artist, first.artist) &&
        strict(item.title) === strict(first.title) &&
        strict(item.title) === strict(jp.trackName) &&
        Math.abs(item.duration - jp.trackTimeMillis) <= 1000,
    ) ||
    new Set(candidates.map((item) => item.id.toLowerCase())).size !== candidates.length ||
    new Set(candidates.map((item) => item.url)).size !== candidates.length ||
    candidates.filter((item) => Math.abs(item.duration - jp.trackTimeMillis) <= 1).length < 1
  )
    return null
  const identities = candidates.map((candidate) =>
    rows.filter((row) => {
      const idMatches = text(row.id) && row.id.toLowerCase() === candidate.id.toLowerCase()
      return idMatches || safeSpotifyTrackUrl(row.href) === candidate.url
    }),
  )
  if (identities.some((matches) => matches.length !== 1)) return null
  const conflictingSameArtist = rows.some((row) => {
    if (!text(row.trackTitle) || strict(row.trackTitle) !== strict(jp.trackName)) return false
    const credits = row.artists
    if (!Array.isArray(credits) || credits.length !== 1 || !isRow(credits[0])) return true
    const credit = credits[0]
    if (
      strict(String(credit.name ?? '')) !== strict(first.artist.name) &&
      credit.id !== first.artist.id &&
      !recording.artists.has(strict(String(credit.name ?? '')))
    )
      return false
    const match = matchTrackForTiming(row, recording)
    return !match || !jpAvailable(row.availableCountries) || !candidates.some((item) => sameCandidate(item, match))
  })
  if (conflictingSameArtist) return null
  request.onBackgroundProof?.()
  const data = await requestAlbums(recording, request, jp.trackName)
  return isRow(data) ? findPagedSingle(recording, data, request, candidates) : null
}
export async function findExactTimedSingle(
  recording: Recording,
  rows: Row[],
  request: RequestJson,
  completeTrackSearch = false,
  allowVerifiedAliasBackground = false,
) {
  const { jp } = recording
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount !== 1 ||
    (request.remaining?.() ?? 0) < 3
  )
    return undefined
  const candidates: Candidate[] = []
  for (const row of rows) {
    if (
      !text(row.trackTitle) ||
      strict(row.trackTitle) !== strict(jp.trackName) ||
      !Array.isArray(row.artists) ||
      row.artists.length !== 1 ||
      !isRow(row.artists[0]) ||
      !text(row.artists[0].name) ||
      strict(row.artists[0].name) !== strict(jp.artistName)
    )
      continue
    const candidate = matchTrackForTiming(row, recording)
    if (!candidate || !jpAvailable(row.availableCountries)) return null
    candidates.push(candidate)
  }
  if (candidates.length < 2) {
    if (
      candidates.length === 0 &&
      allowVerifiedAliasBackground &&
      request.backgroundProof === true &&
      recording.aliasArtist &&
      recording.aliasTitle &&
      strict(recording.aliasTitle) === strict(jp.trackName)
    ) {
      const aliasCandidates: Candidate[] = []
      for (const row of rows) {
        if (
          !text(row.trackTitle) ||
          strict(row.trackTitle) !== strict(jp.trackName) ||
          !Array.isArray(row.artists) ||
          row.artists.length !== 1 ||
          !isRow(row.artists[0]) ||
          !text(row.artists[0].name) ||
          strict(row.artists[0].name) !== strict(recording.aliasArtist)
        )
          continue
        const match = matchTrackForTiming(row, recording)
        if (!match || !jpAvailable(row.availableCountries)) return null
        aliasCandidates.push(match)
      }
      if (aliasCandidates.length >= 2)
        return proveNearbySingleCandidates(recording, rows, aliasCandidates, request, completeTrackSearch)
    }
    return undefined
  }
  const candidate = exactTiming(candidates, jp.trackTimeMillis)
  if (!candidate) return proveNearbySingleCandidates(recording, rows, candidates, request, completeTrackSearch)
  const albums = (await trackAlbums(candidate, request))
    .map((row) => regionalAlbum(row, candidate))
    .filter(
      (album) =>
        album &&
        jpAvailable(album.row.availableCountries) &&
        album.released === recording.released &&
        album.row.totalTracks === 1 &&
        text(album.row.name) &&
        strict(album.row.name).replace(/\s+-\s+single$/u, '') === strict(jp.trackName),
    )
  const album = albums[0]
  if (albums.length !== 1 || !album) return null
  const upc = barcode(album.row)
  if (!upc) return null
  const proof = await releaseEvidence(album.id, upc, request, (apple) => matchesAppleRelease(apple, recording, upc))
  const item = proof?.items[0]
  if (proof?.items.length !== 1 || !item || (item.reccoAlbumId !== undefined && item.reccoAlbumId !== album.id))
    return null
  const match = matchTrackForTiming(item, recording)
  return match && sameCandidate(match, candidate) && sameRegionalArtist(match.artist, candidate.artist)
    ? candidate.url
    : null
}
export async function findTimedSingle(recording: Recording, rows: Row[], request: RequestJson) {
  const { jp, collection, aliasTitle, aliasArtist } = recording
  const singleName = (name: string) => strict(name).replace(/\s+-\s+single$/u, '')
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount !== 1 ||
    !aliasTitle ||
    !aliasArtist ||
    !/[A-Za-z]/u.test(aliasTitle) ||
    !/[A-Za-z]/u.test(aliasArtist) ||
    !text(jp.collectionName) ||
    !text(collection.collectionName) ||
    singleName(jp.collectionName) !== strict(jp.trackName) ||
    ![strict(jp.trackName), strict(aliasTitle)].includes(singleName(collection.collectionName)) ||
    (request.remaining?.() ?? 0) < 3
  )
    return null
  const candidates = rows
    .map((row) => matchTrackForTiming(row, recording))
    .filter(
      (candidate): candidate is Candidate =>
        !!candidate &&
        strict(candidate.title) === strict(aliasTitle) &&
        candidate.artist.name === strict(aliasArtist) &&
        sameRegionalArtist(candidate.artist, candidate.artist) &&
        Math.abs(candidate.duration - jp.trackTimeMillis) > DURATION_TOLERANCE_MS &&
        Math.abs(candidate.duration - jp.trackTimeMillis) <= 200,
    )
  if (candidates.length !== 1) return null
  const candidate = candidates[0]
  if (!candidate) return null
  const albums = (await trackAlbums(candidate, request))
    .map((row) => regionalAlbum(row, candidate))
    .filter(
      (album) =>
        album &&
        album.row.totalTracks === 1 &&
        text(album.row.name) &&
        [strict(jp.trackName), strict(aliasTitle)].includes(singleName(album.row.name)),
    )
  const sameDay = albums.filter((album) => album?.released === recording.released)
  const album = sameDay[0]
  if (
    sameDay.length !== 1 ||
    !album ||
    !albums.some(
      (other) =>
        other &&
        jpAvailable(other.row.availableCountries) &&
        text(other.row.name) &&
        text(album.row.name) &&
        singleName(other.row.name) === singleName(album.row.name),
    )
  )
    return null
  const upc = barcode(album.row)
  if (!upc) return null
  const proof = await releaseEvidence(album.id, upc, request, (apple) => matchesAppleRelease(apple, recording, upc))
  if (proof?.items.length !== 1) return null
  const item = proof.items[0]
  if (!item) return null
  if (item.reccoAlbumId !== undefined && item.reccoAlbumId !== album.id) return null
  const match = matchTrackForTiming(item, recording)
  return match && sameCandidate(match, candidate) && sameRegionalArtist(match.artist, candidate.artist)
    ? candidate.url
    : null
}
export async function findRepeatedSingle(recording: Recording, candidates: Candidate[], request: RequestJson) {
  if (request.backgroundProof === false) return null
  const title = recording.jp.trackName
  if (
    !recording.canVerifyEdition ||
    !recording.canCheckUpc ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount !== 1 ||
    [...title].length < 3 ||
    !sameCandidateSet(candidates, recording) ||
    candidates.length < 3 ||
    candidates.length > 25 ||
    new Set(candidates.map((candidate) => candidate.id.toLowerCase())).size !== candidates.length ||
    new Set(candidates.map((candidate) => candidate.url)).size !== candidates.length ||
    !candidates.every(
      (candidate) =>
        strict(candidate.title) === strict(title) && Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 1,
    )
  )
    return null
  if ((request.remaining?.() ?? 0) < 4) return null
  request.onBackgroundProof?.()
  const data = await requestAlbums(recording, request, title)
  return isRow(data) ? findPagedSingle(recording, data, request, candidates) : null
}

export async function findOriginalRelease(recording: Recording, candidates: Candidate[], request: RequestJson) {
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length > 0 ||
    recording.trackCount < 2 ||
    recording.trackCount > 50 ||
    (candidates.length !== 1 && candidates.length < 3) ||
    !sameCandidateSet(candidates, recording)
  )
    return null
  const candidate = candidates[0]
  if (!candidate) return null
  let rows: Row[]
  if (candidates.length === 1) {
    rows = singlePage(await request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`)))
  } else {
    rows = await searchAlbums(recording, request)
  }
  const albums = rows
    .map((row) => releaseAlbum(row, recording, candidate))
    .filter((release): release is Release => release !== null)
  if (albums.length !== 1) return null
  const release = albums[0]
  if (!release) return null
  const evidence = await releaseEvidence(release.album.id, release.upc, request, (rows) =>
    matchesAppleRelease(rows, recording, release.upc),
  )
  return evidence ? verifyOriginalRoster(evidence.items, recording, candidates, release.album.id) : null
}

function regionalAlbum(row: Row, candidate: Candidate) {
  const released = day(row.releaseDate)
  if (
    !text(row.id) ||
    !UUID.test(row.id) ||
    !text(row.name) ||
    row.releaseDateFormat !== 'day' ||
    released === null ||
    !Array.isArray(row.artists) ||
    row.artists.length !== 1 ||
    !isRow(row.artists[0]) ||
    !text(row.artists[0].id) ||
    !text(row.artists[0].name)
  )
    return null
  const artist = row.artists[0]
  const identity = {
    id: artist.id as string,
    name: strict(artist.name as string),
    rawName: artist.name as string,
    href: text(artist.href) ? artist.href : null,
  }
  return sameRegionalArtist(identity, candidate.artist) ? { row, id: row.id, released } : null
}
function originalRegionalAlbum(row: Row, recording: Recording, candidate: Candidate) {
  const album = regionalAlbum(row, candidate)
  return album &&
    text(row.name) &&
    recording.albums.has(
      strict(row.name)
        .replace(/\s+-\s+(single|ep)$/u, '')
        .trim(),
    ) &&
    row.totalTracks === recording.trackCount
    ? album
    : null
}
function trackAlbums(candidate: Candidate, request: RequestJson) {
  return request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`)).then(singlePage)
}
function regionalRoster(items: Row[], recording: Recording, evidence: RegionalEvidence, albumId: string) {
  const { target } = evidence
  if (
    items.length !== recording.trackCount ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => item.href)).size !== items.length ||
    new Set(items.map((item) => item.isrc)).size !== items.length
  )
    return null
  if (
    evidence.mode === 'partial' &&
    !recording.audio.every(
      (track) =>
        track.artistId === recording.jp.artistId && strict(track.artistName) === strict(recording.jp.artistName),
    )
  )
    return null
  const used = new Set<number>()
  let result: string | null = null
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
      (item.reccoAlbumId !== undefined && item.reccoAlbumId !== albumId) ||
      !Array.isArray(item.artists) ||
      !isRow(item.artists[0]) ||
      !item.artists.every((artist) => isRow(artist) && text(artist.id) && UUID.test(artist.id) && text(artist.name))
    )
      return null
    const primary = item.artists[0]
    if (
      !text(primary.id) ||
      !text(primary.name) ||
      primary.id !== target.artist.id ||
      strict(primary.name) !== target.artist.name ||
      primary.href !== target.artist.href
    )
      return null
    if (evidence.mode === 'reissues') {
      if (recording.titles.has(strict(item.trackTitle))) {
        const match = matchTrack(item, recording)
        if (result || !match || !sameCandidate(match, target) || !sameRegionalArtist(match.artist, target.artist))
          return null
        result = match.url
        used.add(recording.jp.trackId)
        continue
      }
      const itemFeature = titleFeature(item.trackTitle as string)
      const possible = recording.audio.filter((track) => {
        const appleFeature = titleFeature(track.trackName)
        const tolerance = Math.min(track.trackTimeMillis * 0.015, 4000)
        return (
          track.trackId !== recording.jp.trackId &&
          !used.has(track.trackId) &&
          track.artistId === recording.jp.artistId &&
          strict(track.artistName) === strict(recording.jp.artistName) &&
          appleFeature.base === itemFeature.base &&
          Math.abs(track.trackTimeMillis - (item.durationMs as number)) <= tolerance
        )
      })
      if (possible.length !== 1) return null
      const appleTrack = possible[0]
      if (!appleTrack) return null
      const appleFeature = titleFeature(appleTrack.trackName)
      const expectedGuests = appleFeature.note ? appleFeature.note.split(/\s*(?:,|&| and )\s*/u).map(strict) : []
      const actualGuests = item.artists.slice(1).map((credit) => strict((credit as Row).name as string))
      if (
        (itemFeature.note && itemFeature.note !== appleFeature.note) ||
        expectedGuests.length !== actualGuests.length ||
        expectedGuests.some((name, index) => name !== actualGuests[index])
      )
        return null
      used.add(appleTrack.trackId)
      continue
    }
    // 非対象曲の地域だけを許容し、元盤全曲を曲名と尺で一対一に対応させる。
    const possible = recording.audio.filter(
      (track) =>
        strict(track.trackName) === strict(item.trackTitle as string) &&
        Math.abs(track.trackTimeMillis - (item.durationMs as number)) <= 1,
    )
    const apple = possible[0]
    if (possible.length !== 1 || !apple || used.has(apple.trackId)) return null
    used.add(apple.trackId)
    if (apple.trackId !== recording.jp.trackId) continue
    const match = matchTrack(item, recording)
    if (
      !match ||
      !evidence.candidates.some(
        (candidate) => sameCandidate(match, candidate) && sameRegionalArtist(match.artist, candidate.artist),
      )
    )
      return null
    result = match.url
  }
  return evidence.mode === 'reissues' && used.size !== recording.audio.length ? null : result
}
// 通常の元盤照合が失敗した登録だけで、地域差を独立に検証する。
export async function findRegionalRelease(recording: Recording, evidence: RegionalEvidence, request: RequestJson) {
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount < 3 ||
    recording.trackCount > 50 ||
    (request.remaining?.() ?? 0) < 2
  )
    return null
  if (evidence.mode === 'foreign') {
    const foreign = evidence.foreign
    if (!foreign || (request.remaining?.() ?? 0) < 3) return null
    const releases = (await trackAlbums(foreign, request))
      .map((row) => originalRegionalAlbum(row, recording, foreign))
      .filter((album) => !!album)
      .map((album) => ({ ...album, upc: barcode(album.row) }))
      .filter((album): album is typeof album & { upc: string } => !!album.upc)
      .sort((a, b) => a.upc.padStart(14, '0').localeCompare(b.upc.padStart(14, '0')))
    const original = releases[0]
    if (
      !original?.upc ||
      !matchesAppleRelease(await lookupJapan(request, { upc: original.upc }), recording, original.upc)
    )
      return null
    const best = (await trackAlbums(evidence.target, request))
      .map((row) => regionalAlbum(row, evidence.target))
      .filter(
        (album) =>
          album &&
          jpAvailable(album.row.availableCountries) &&
          album.released > original.released &&
          text(album.row.name) &&
          /(?:\bbest\b|ベスト|greatest hits)/iu.test(album.row.name) &&
          !/(?:\blive\b|cover|remix|karaoke|instrumental|ライブ|カバー|リミックス)/iu.test(album.row.name),
      )
    return best.length === 1 ? evidence.target.url : null
  }
  let rows: Row[]
  if (evidence.mode === 'partial') {
    rows = await searchAlbums(recording, request)
  } else {
    rows = await trackAlbums(evidence.target, request)
  }
  const albums = rows
    .map((row) => originalRegionalAlbum(row, recording, evidence.target))
    .filter((album) => album && album.released === recording.released)
  if (albums.length !== 1) return null
  const album = albums[0]
  if (!album) return null
  const upc = barcode(album.row)
  if (!upc) return null
  const proof = await releaseEvidence(album.id, upc, request, (rows) => matchesAppleRelease(rows, recording, upc))
  return proof ? regionalRoster(proof.items, recording, evidence, album.id) : null
}

export async function findVariantRelease(
  recording: Recording,
  variant: Variant,
  candidates: Candidate[],
  firstIds: Set<string>,
  request: RequestJson,
) {
  const candidate = candidates[0]
  if (
    !candidate ||
    candidates.length < (variant.kind === 'double' ? 3 : 1) ||
    candidates.length > 25 ||
    (variant.kind === 'double' && (!recording.aliasTitle || !recording.aliasArtist || candidates.length !== 3)) ||
    (request.remaining?.() ?? 0) < 3
  )
    return null
  const albums = (await searchAlbums(recording, request, variant.label)).filter((row) => {
    if (!variantAlbumMatches(row, recording, variant, candidate)) return false
    const released = day(row.releaseDate)
    if (released === null) return false
    const difference = released - recording.released
    return variant.kind === 'double' ? difference >= 0 && difference <= 14 * 86400000 : difference === 0
  })
  const album = albums[0]
  if (albums.length !== 1 || !album || !text(album.id)) return null
  const upc = barcode(album)
  if (!upc) return null
  const evidence = await releaseEvidence(album.id as string, upc, request, (rows) =>
    variant.kind === 'double' ? matchesAppleRelease(rows, recording, upc) : rows.length === 0,
  )
  return evidence ? variantRoster(evidence.items, recording, variant, candidates, firstIds, album.id as string) : null
}
export async function findLocalizedRelease(recording: Recording, candidate: Candidate, request: RequestJson) {
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount < 3 ||
    recording.trackCount > 50 ||
    (request.remaining?.() ?? 0) < 3 ||
    !text(recording.collection.collectionName)
  )
    return null
  const alternate = { ...recording, artists: new Set([candidate.artist.name]) }
  const rows = singlePage(await request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`)))
  const releases = rows.filter((row) => {
    const album = matchAlbum(row, alternate)
    const artist = Array.isArray(row.artists) && isRow(row.artists[0]) ? row.artists[0] : null
    const href = artist && text(artist.href) ? artist.href : null
    const name = row.name
    return (
      !!album &&
      album.artist.id === candidate.artist.id &&
      album.artist.name === candidate.artist.name &&
      album.released === recording.released &&
      row.totalTracks === recording.trackCount &&
      text(name) &&
      recording.albums.has(strict(name as string)) &&
      (!candidate.artist.href || href === candidate.artist.href) &&
      (href === null || /^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/u.test(href))
    )
  })
  const release = releases[0]
  if (releases.length !== 1 || !release || !text(release.id)) return null
  const upc = barcode(release)
  if (!upc) return null
  const albumId = release.id as string
  const proof = await releaseEvidence(albumId, upc, request, (appleRows) =>
    matchesAppleRelease(appleRows, recording, upc),
  )
  if (!proof) return null
  const artist = Array.isArray(release.artists) && isRow(release.artists[0]) ? release.artists[0] : null
  const artistHref = artist && text(artist.href) ? artist.href : candidate.artist.href
  if (
    artistHref &&
    (!/^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/u.test(artistHref) ||
      (candidate.artist.href && artistHref !== candidate.artist.href))
  )
    return null
  return verifyLocalizedRoster(proof.items, recording, candidate, albumId, artistHref as string | null)
}
export async function findAlignedRelease(recording: Recording, candidates: Candidate[], request: RequestJson) {
  if (candidates.length < 2 || (request.remaining?.() ?? 0) < 3) return null
  const plan = alignedPlan(candidates, recording)
  if (!plan) return null
  const first = candidates[0]
  if (!first) return null
  const rows =
    plan.mode === 'nearest'
      ? await trackAlbums(plan.candidate, request)
      : await searchAlbums(recording, request, plan.query)
  const albums = rows.filter((row) =>
    alignedAlbum(row, recording, first, plan.mode === 'reading' ? plan.query : undefined),
  )
  const album = albums[0]
  if (albums.length !== 1 || !album || !text(album.id)) return null
  const upc = barcode(album)
  if (!upc || !alignedUpcConsistent(recording, upc)) return null
  const albumId = album.id as string
  const proof = await releaseEvidence(
    albumId,
    upc,
    request,
    (appleRows) =>
      matchesAppleRelease(appleRows, recording, upc) || (plan.mode === 'nearest' && appleRows.length === 0),
  )
  return proof
    ? alignedRoster(proof.items, recording, plan.mode === 'nearest' ? [plan.candidate] : candidates, albumId)
    : null
}
function verifiedRecording(
  item: Row,
  apple: AppleTrack,
  candidate: Candidate,
  barcodeMatched: boolean,
  recording: Recording,
  artistEdition = false,
) {
  if (
    !text(item.isrc) ||
    !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(item.isrc) ||
    !text(item.href) ||
    safeSpotifyTrackUrl(item.href) !== item.href ||
    !positive(item.durationMs) ||
    Math.abs(item.durationMs - apple.trackTimeMillis) > 1
  )
    return false
  if (barcodeMatched) {
    if (!recording.videos.length) return true
    const artists = item.artists
    return (
      jpAvailable(item.availableCountries) &&
      apple.artistId === recording.jp.artistId &&
      strict(apple.artistName) === strict(recording.jp.artistName) &&
      Array.isArray(artists) &&
      isRow(artists[0]) &&
      artists[0].id === candidate.artist.id &&
      text(artists[0].name) &&
      strict(artists[0].name) === candidate.artist.name
    )
  }
  // 映像付きで UPC の逆引きが 0 件なら全音源で歌手・曲名・配信国まで確認する。
  const artists = item.artists
  return (
    jpAvailable(item.availableCountries) &&
    Array.isArray(artists) &&
    artists.length === 1 &&
    isRow(artists[0]) &&
    artists[0].id === candidate.artist.id &&
    text(artists[0].name) &&
    strict(artists[0].name) === candidate.artist.name &&
    (!artistEdition || isVerifiedArtistEdition(recording, artists[0])) &&
    apple.artistId === recording.jp.artistId &&
    strict(apple.artistName) === strict(recording.jp.artistName) &&
    text(item.trackTitle) &&
    strict(item.trackTitle) === strict(apple.trackName)
  )
}
async function verifyRelease(recording: Recording, release: Release, request: RequestJson) {
  const { album, upc, candidate, artistEdition = false } = release
  const recordingForMatch =
    artistEdition && candidate ? { ...recording, artists: new Set([candidate.artist.name]) } : recording
  const allowSinglePair =
    !artistEdition &&
    !!candidate &&
    recording.trackCount === 1 &&
    album.released === recording.released &&
    Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 1
  let barcodeMatched = false
  const accepts = (rows: Row[]) => {
    barcodeMatched = matchesAppleRelease(rows, recording, upc)
    if (
      !barcodeMatched &&
      request.backgroundProof !== false &&
      allowSinglePair &&
      appleSingleRows(rows, recording, upc)
    ) {
      barcodeMatched = true
      request.onBackgroundProof?.()
    }
    return (
      barcodeMatched ||
      (!artistEdition &&
        !!candidate &&
        !rows.length &&
        recording.videos.length > 0 &&
        recording.trackCount >= 3 &&
        album.released === recording.released)
    )
  }
  const evidence = await releaseEvidence(
    album.id,
    upc,
    request,
    accepts,
    !!candidate && !artistEdition && !recording.requiresEdition,
  )
  if (!evidence) return null
  const { items } = evidence
  const verifyRoster = () => {
    if (items.length !== recording.trackCount || new Set(items.map((t) => t.id)).size !== items.length) return null
    if (
      candidate &&
      (new Set(items.map((t) => t.isrc)).size !== items.length ||
        new Set(items.map((t) => t.href)).size !== items.length)
    )
      return null
    // まず広い許容差で重複を排除し、検索で絞れなかった盤は全曲で誤差 1ms 以内を要求する。
    const used = new Set<number>()
    let target: Candidate | null = null
    for (const item of items) {
      const duration = item.durationMs
      if (
        !positive(duration) ||
        !text(item.id) ||
        !UUID.test(item.id) ||
        !text(item.trackTitle) ||
        [item.reccoAlbumId, item.albumId].some(
          (id) => id !== undefined && (!text(id) || id.toLowerCase() !== album.id.toLowerCase()),
        )
      )
        return null
      const near = recording.audio.filter((t) => Math.abs(t.trackTimeMillis - duration) <= DURATION_TOLERANCE_MS)
      const apple = near[0]
      if (near.length !== 1 || !apple || used.has(apple.trackId)) return null
      used.add(apple.trackId)
      if (
        candidate &&
        !verifiedRecording(item, apple, candidate, barcodeMatched && !artistEdition, recording, artistEdition)
      )
        return null
      if (apple.trackId !== recording.jp.trackId) {
        if (!matchesOtherTrack(item, item.trackTitle, apple, recording, barcodeMatched, candidate)) return null
        continue
      }
      const itemArtists = item.artists
      if (
        candidate &&
        Array.isArray(itemArtists) &&
        itemArtists.length === 1 &&
        isRow(itemArtists[0]) &&
        text(itemArtists[0].href) &&
        text(candidate.artist.href) &&
        itemArtists[0].href !== candidate.artist.href
      )
        return null
      target = matchTrack(item, recordingForMatch)
      if (!target || (candidate && !sameCandidate(target, candidate))) return null
      if (!recording.compilation && (target.artist.id !== album.artist.id || target.artist.name !== album.artist.name))
        return null
    }
    if (!target || items.filter((item) => item.isrc === target?.isrc).length !== 1) return null
    return target.url
  }
  const verified = verifyRoster()
  if (
    verified ||
    candidate ||
    artistEdition ||
    !barcodeMatched ||
    request.backgroundProof === false ||
    recording.trackCount === 1 ||
    recording.compilation ||
    recording.videos.length ||
    !recording.canVerifyEdition ||
    !recording.canCheckUpc ||
    album.released !== recording.released
  )
    return verified
  return findVersionPair(recording, album, upc, items, request)
}

// 同じ録音が複数盤にある場合も、元の Apple 盤と一致する収録先だけを残す。
export async function findEditionTrack(recording: Recording, candidates: Candidate[], request: RequestJson) {
  if (!recording.canVerifyEdition || recording.trackCount > 50 || candidates.length > 2) return null
  let selected: Release | undefined
  for (const candidate of candidates) {
    const rows = singlePage(await request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`)))
    if (!rows.length) return null
    for (const row of rows) {
      const ordinaryAlbum = matchAlbum(row, recording, true)
      const allowArtistEdition =
        !recording.compilation &&
        !recording.artists.has(candidate.artist.name) &&
        isVerifiedArtistEdition(recording, candidate.artist)
      const album = ordinaryAlbum ?? (allowArtistEdition ? matchArtistEditionAlbum(row, recording) : null)
      const artistEdition = !ordinaryAlbum && !!album
      if (
        !album ||
        (!recording.compilation &&
          (album.artist.id !== candidate.artist.id || album.artist.name !== candidate.artist.name))
      )
        continue
      const upc = barcode(album)
      if (!upc || selected) return null
      selected = { album, upc, candidate, artistEdition }
    }
  }
  if (selected) return verifyRelease(recording, selected, request)
  const candidate = candidates[0]
  if (
    candidates.length === 1 &&
    candidate &&
    recording.canCheckUpc &&
    !recording.compilation &&
    recording.videos.length === 0 &&
    recording.artists.has(candidate.artist.name)
  )
    return findOriginalRelease(recording, candidates, request)
  return null
}
// 曲候補が得られない場合は、通常のアルバム検索から一意に識別できる盤を調べる。
export async function findPagedSingle(
  recording: Recording,
  data: Row,
  request: RequestJson,
  expectedTracks?: readonly Candidate[],
): Promise<string | null> {
  if (request.backgroundProof === false) return null
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.trackCount !== 1 ||
    recording.compilation ||
    recording.videos.length ||
    !isAppleTrack(recording.jp) ||
    recording.jp.discNumber !== 1 ||
    recording.jp.trackNumber !== 1 ||
    (request.remaining?.() ?? 0) < 3
  )
    return null
  if (
    !Array.isArray(data.content) ||
    !data.content.every(isRow) ||
    typeof data.totalPages !== 'number' ||
    !Number.isSafeInteger(data.totalPages) ||
    typeof data.totalElements !== 'number' ||
    !Number.isSafeInteger(data.totalElements) ||
    (data.page !== undefined && data.page !== 0) ||
    (data.number !== undefined && data.number !== 0)
  )
    return null
  const content = data.content
  const fullPagedResults =
    data.totalPages > 1 &&
    data.totalElements >= 26 &&
    data.size === 25 &&
    content.length === 25 &&
    data.totalPages === Math.ceil(data.totalElements / 25)
  const fullSinglePageResults =
    !!expectedTracks &&
    data.totalPages === 1 &&
    data.totalElements === content.length &&
    content.length >= 1 &&
    content.length <= 25 &&
    data.size === 25
  if (!fullPagedResults && !fullSinglePageResults) return null
  const page = { items: content }
  const officialNames = [
    recording.jp.collectionName,
    recording.collection.collectionName,
    recording.aliasTitle ? `${recording.aliasTitle} - Single` : null,
  ].filter((name): name is string => text(name))
  const albumNames = officialNames
    .map((name) => strict(name).replace(/\s+-\s+single$/u, ''))
    .filter((name) => recording.titles.has(name))
  const candidates = page.items.filter((row) => {
    const artists = row.artists
    const hasRecordingArtist =
      Array.isArray(artists) &&
      artists.some((artist) => isRow(artist) && text(artist.name) && recording.artists.has(strict(artist.name)))
    return (
      text(row.name) &&
      albumNames.includes(strict(row.name)) &&
      hasRecordingArtist &&
      row.releaseDateFormat === 'day' &&
      day(row.releaseDate) === recording.released
    )
  })
  if (candidates.length !== 1) return null
  const rawAlbum = candidates[0]
  if (!rawAlbum) return null
  const album = matchAlbum(rawAlbum, recording)
  const artists = rawAlbum.artists
  const artistRow = Array.isArray(artists) && artists.length === 1 && isRow(artists[0]) ? artists[0] : null
  if (
    !album ||
    !artistRow ||
    rawAlbum.albumType !== 'single' ||
    rawAlbum.releaseDateFormat !== 'day' ||
    day(rawAlbum.releaseDate) !== recording.released ||
    !text(rawAlbum.href) ||
    !/^https:\/\/open\.spotify\.com\/album\/[A-Za-z0-9]{22}$/.test(rawAlbum.href) ||
    !text(artistRow.href) ||
    !/^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/.test(artistRow.href) ||
    !barcode(rawAlbum)
  )
    return null
  if (
    page.items.filter((row) => text(row.id) && text(rawAlbum.id) && row.id.toLowerCase() === rawAlbum.id.toLowerCase())
      .length !== 1
  )
    return null
  const upc = barcode(rawAlbum)
  if (!upc || !suppliedAppleBarcodeMatches(recording.collection, upc)) return null
  if ((request.remaining?.() ?? 0) < 3) return null
  if (!expectedTracks) request.onBackgroundProof?.()
  const proof = await releaseEvidence(
    album.id,
    upc,
    request,
    (rows) => matchesAppleRelease(rows, recording, upc) || !!appleSingleRows(rows, recording, upc),
  )
  if (proof?.items.length !== 1) return null
  const [item] = proof.items
  if (
    !item ||
    !text(item.id) ||
    !UUID.test(item.id) ||
    [item.reccoAlbumId, item.albumId].some(
      (id) => id !== undefined && (!text(id) || !UUID.test(id) || id.toLowerCase() !== album.id.toLowerCase()),
    )
  )
    return null
  const track = matchTrack(item, recording)
  if (
    !track ||
    !text(item.href) ||
    item.href !== track.url ||
    !text(item.isrc) ||
    !sameRegionalArtist(track.artist, album.artist) ||
    Math.abs((item.durationMs as number) - recording.jp.trackTimeMillis) > 1 ||
    !(
      (item.discNumber === undefined && item.trackNumber === undefined) ||
      (item.discNumber === 1 && item.trackNumber === 1)
    )
  )
    return null
  if (
    expectedTracks &&
    (!strict(String(rawAlbum.name)) ||
      strict(String(rawAlbum.name)) !== strict(recording.jp.trackName) ||
      !expectedTracks.some(
        (expected) =>
          sameCandidate(expected, track) &&
          sameRegionalArtist(expected.artist, track.artist) &&
          expected.url === track.url &&
          expected.title === recording.jp.trackName,
      ))
  )
    return null
  if ((request.remaining?.() ?? 0) < 1) return null
  const reverse = await confirmTrackAlbum(recording, album, upc, track.id, request)
  const url =
    reverse &&
    reverse.id === album.id &&
    reverse.href === rawAlbum.href &&
    reverse.albumType === 'single' &&
    strict(String(reverse.name ?? '')) === strict(String(rawAlbum.name)) &&
    Array.isArray(reverse.artists) &&
    reverse.artists.length === 1 &&
    isRow(reverse.artists[0]) &&
    reverse.artists[0].href === artistRow.href
      ? track.url
      : null
  return url
}
export async function findAlbumTrack(recording: Recording, request: RequestJson, allowPagedSingle = false) {
  if (
    recording.canCheckUpc &&
    recording.canVerifyEdition &&
    recording.trackCount === 1 &&
    [...strict(recording.jp.trackName)].length < 3 &&
    text(recording.jp.collectionName) &&
    [...strict(recording.jp.collectionName).replace(/\s+-\s+single$/u, '')].length < 3 &&
    recording.aliasTitle &&
    recording.aliasArtist
  ) {
    const { findShortSingle } = await import('./spotify-short-single')
    const single = await findShortSingle(recording, request)
    if (single) return single
  }
  if (!recording.canCheckUpc || recording.trackCount > 50) return null
  const raw = await requestAlbums(recording, request)
  if (
    allowPagedSingle &&
    request.backgroundProof &&
    raw &&
    isRow(raw) &&
    raw.totalPages !== 1 &&
    recording.trackCount === 1 &&
    (request.remaining?.() ?? 0) >= 3
  ) {
    return findPagedSingle(recording, raw, request)
  }
  const searched = singlePage(raw)
  const matches = searched.map((row) => matchAlbum(row, recording)).filter((a) => a !== null)
  const album = matches[0]
  if (
    !searched.length &&
    recording.canVerifyEdition &&
    recording.trackCount >= 3 &&
    (request.remaining?.() ?? 0) >= 3
  ) {
    const label = originalReleaseLabel(recording)
    const alias = recording.aliasArtist
    if (label?.includes('/') && alias && /^\p{ASCII}+$/u.test(alias)) {
      const rows = await searchAlbums(recording, request, label.replace(/\//gu, '／'))
      const alternate = rows
        .map((row) => {
          if (!text(row.name) || strict(row.name).replace(/\s+-\s+(?:single|ep)$/u, '') !== strict(label)) return null
          const artist =
            Array.isArray(row.artists) && row.artists.length === 1 && isRow(row.artists[0]) ? row.artists[0].name : null
          if (
            !text(artist) ||
            !/^\p{ASCII}+$/u.test(artist) ||
            strict(artist) === strict(alias) ||
            strict(artist).replace(/ /gu, '') !== strict(alias).replace(/ /gu, '')
          )
            return null
          const match = matchAlbum(row, { ...recording, artists: new Set([strict(artist)]) })
          return match?.released === recording.released ? match : null
        })
        .filter((match): match is Album => !!match)
      if (alternate.length === 1) {
        const selected = alternate[0]
        if (!selected) return null
        const upc = barcode(selected)
        return upc ? verifyExactRelease(recording, selected, upc, request, 'slash') : null
      }
    }
  }
  if (matches.length !== 1 || !album) return null
  const upc = barcode(album)
  return upc ? verifyRelease(recording, { album, upc }, request) : null
}
