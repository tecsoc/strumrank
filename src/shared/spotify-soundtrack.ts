import { safeSpotifyTrackUrl } from './links'
import {
  type Candidate,
  day,
  isAppleTrack,
  isRow,
  jpAvailable,
  lookupJapan,
  type Recording,
  type RequestJson,
  type Row,
  strict,
  text,
  UUID,
} from './spotify-catalog'

function page(value: unknown) {
  return isRow(value) && value.totalPages === 1 && Array.isArray(value.content) && value.content.every(isRow)
    ? value.content
    : null
}

function barcode(row: Row) {
  const value = row.upc ?? row.ean
  if (!text(value) || !/^(?=.*[1-9])(?:\d{8}|\d{12}|\d{13}|\d{14})$/u.test(value)) return null
  if (row.ean != null && (!text(row.ean) || row.ean.padStart(14, '0') !== value.padStart(14, '0'))) return null
  const sum = [...value].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0)
  return sum % 10 === 0 ? value : null
}

function artistIdentity(value: unknown, name: string) {
  if (
    !isRow(value) ||
    !text(value.id) ||
    !UUID.test(value.id) ||
    !text(value.name) ||
    strict(value.name) !== strict(name) ||
    !text(value.href) ||
    !/^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/u.test(value.href)
  )
    return null
  return { id: value.id, href: value.href }
}

function soundtrackClue(recording: Recording, items: Row[]) {
  const { jp, collection } = recording
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount < 3 ||
    recording.trackCount > 50 ||
    !recording.aliasTitle ||
    !recording.aliasArtist ||
    !text(jp.collectionName) ||
    !text(collection.collectionName) ||
    recording.albums.size !== 2 ||
    collection.artistId !== jp.artistId ||
    collection.artistId === undefined
  )
    return null
  const match = items.filter((row) => {
    if (!text(row.trackTitle)) return false
    const prefix = `${jp.trackName} - `
    if (!strict(row.trackTitle).startsWith(strict(prefix))) return false
    const titleParts = /^(.*?)\s+-\s+(.+?)\s+from\s+(.+)$/iu.exec(row.trackTitle)
    if (!titleParts?.[1] || !titleParts[2] || !titleParts[3] || strict(titleParts[1]) !== strict(jp.trackName))
      return false
    if (/\b(?:live|remix|instrumental|acoustic|karaoke|cover|version|ver\.?)\b/iu.test(titleParts[2])) return false
    const work = strict(titleParts[3])
    if ([...work].length < 3 || ![...recording.albums].every((album) => strict(album).endsWith(work))) return false
    return (
      jpAvailable(row.availableCountries) &&
      Array.isArray(row.artists) &&
      row.artists.length === 1 &&
      artistIdentity(row.artists[0], jp.artistName) !== null &&
      Number.isSafeInteger(row.durationMs) &&
      (row.durationMs as number) > 0 &&
      Math.abs((row.durationMs as number) - jp.trackTimeMillis) <= 1000 &&
      text(row.isrc) &&
      /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(row.isrc) &&
      text(row.id) &&
      UUID.test(row.id) &&
      safeSpotifyTrackUrl(row.href) === row.href
    )
  })
  const row = match[0]
  if (match.length !== 1 || !row || !text(row.trackTitle) || !Array.isArray(row.artists)) return null
  const titleParts = /^(.*?)\s+-\s+(.+?)\s+from\s+(.+)$/iu.exec(row.trackTitle)
  const artist = artistIdentity(row.artists[0], jp.artistName)
  const url = safeSpotifyTrackUrl(row.href)
  if (!titleParts?.[2] || !titleParts[3] || !artist || !url) return null
  return {
    row,
    candidate: {
      id: row.id as string,
      artist: { id: artist.id, name: strict(jp.artistName), rawName: jp.artistName, href: artist.href },
      url,
      title: row.trackTitle as string,
      duration: row.durationMs as number,
      isrc: row.isrc as string,
    } satisfies Candidate,
    role: titleParts[2],
    work: titleParts[3],
  }
}

function sameArtist(row: Row, name: string, candidate: Candidate) {
  const artist = artistIdentity(row, name)
  return artist?.id === candidate.artist.id && artist.href === candidate.artist.href
}

function exactSingleAlbum(row: Row, recording: Recording, candidate: Candidate, role: string, work: string) {
  const released = day(row.releaseDate)
  return (
    text(row.id) &&
    UUID.test(row.id) &&
    text(row.name) &&
    strict(row.name) === strict(`${recording.jp.trackName} (${role} from ${work})`) &&
    row.totalTracks === 1 &&
    row.releaseDateFormat === 'day' &&
    released !== null &&
    released < recording.released &&
    jpAvailable(row.availableCountries) &&
    Array.isArray(row.artists) &&
    row.artists.length === 1 &&
    isRow(row.artists[0]) &&
    sameArtist(row.artists[0], recording.jp.artistName, candidate)
  )
}

function exactOriginalAlbum(row: Row, recording: Recording, candidate: Candidate) {
  const released = day(row.releaseDate)
  return (
    text(row.id) &&
    UUID.test(row.id) &&
    text(row.name) &&
    text(recording.jp.collectionName) &&
    strict(row.name) === strict(recording.jp.collectionName) &&
    row.totalTracks === recording.trackCount &&
    row.releaseDateFormat === 'day' &&
    released !== null &&
    Math.abs(released - recording.released) <= 86400000 &&
    jpAvailable(row.availableCountries) &&
    Array.isArray(row.artists) &&
    row.artists.length === 1 &&
    isRow(row.artists[0]) &&
    sameArtist(row.artists[0], recording.jp.artistName, candidate)
  )
}

function appleSingleMatches(
  rows: Row[],
  recording: Recording,
  candidate: Candidate,
  role: string,
  work: string,
  upc: string,
  releaseDay: number,
) {
  const collections = rows.filter((row) => row.wrapperType === 'collection')
  const tracks = rows.filter((row) => row.wrapperType === 'track')
  const album = collections[0]
  const track = tracks[0]
  return (
    rows.length === 2 &&
    collections.length === 1 &&
    tracks.length === 1 &&
    album &&
    track &&
    isAppleTrack(track) &&
    album.trackCount === 1 &&
    album.artistId === recording.jp.artistId &&
    text(album.collectionName) &&
    text(recording.aliasTitle) &&
    strict(album.collectionName).startsWith(`${strict(recording.aliasTitle)} (`) &&
    strict(album.collectionName).endsWith(` from ${strict(work)}) - single`) &&
    day(album.releaseDate) === releaseDay &&
    (album.upc === undefined || album.upc === upc) &&
    day(recording.jp.releaseDate) === releaseDay &&
    day(track.releaseDate) === releaseDay &&
    track.artistId === recording.jp.artistId &&
    track.trackNumber === 1 &&
    strict(track.trackName) === strict(`${recording.jp.trackName} (${role} from ${work})`) &&
    track.trackTimeMillis === candidate.duration &&
    Math.abs(track.trackTimeMillis - recording.jp.trackTimeMillis) <= 1000 &&
    track.collectionId === album.collectionId &&
    text(track.collectionName) &&
    strict(track.collectionName) === strict(`${recording.jp.trackName} (${role} from ${work}) - Single`)
  )
}

function originalRoster(rows: Row[], recording: Recording, candidate: Candidate, albumId: string) {
  if (
    rows.length !== recording.trackCount ||
    new Set(rows.map((row) => row.id)).size !== rows.length ||
    new Set(rows.map((row) => row.href)).size !== rows.length ||
    new Set(rows.map((row) => row.isrc)).size !== rows.length
  )
    return false
  let matchCount = 0
  let targetTitleCount = 0
  for (const row of rows) {
    if (
      !text(row.id) ||
      !UUID.test(row.id) ||
      !text(row.href) ||
      safeSpotifyTrackUrl(row.href) !== row.href ||
      !text(row.isrc) ||
      !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/u.test(row.isrc) ||
      !text(row.trackTitle) ||
      !Number.isSafeInteger(row.durationMs) ||
      (row.reccoAlbumId !== undefined && row.reccoAlbumId !== albumId) ||
      !Array.isArray(row.artists) ||
      row.artists.length !== 1 ||
      !isRow(row.artists[0]) ||
      !sameArtist(row.artists[0], recording.jp.artistName, candidate)
    )
      return false
    if (!recording.aliasTitle) return false
    if (strict(row.trackTitle) === strict(recording.aliasTitle)) {
      targetTitleCount++
      if (row.isrc !== candidate.isrc || Math.abs((row.durationMs as number) - recording.jp.trackTimeMillis) > 1)
        return false
      matchCount++
    }
  }
  return matchCount === 1 && targetTitleCount === 1
}

// 先行シングルと収録盤の同一録音を検証し、先行シングルの Spotify URL だけを返す。
export async function findSoundtrack(recording: Recording, firstSearch: Row[], request: RequestJson) {
  const clue = soundtrackClue(recording, firstSearch)
  if (!clue || (request.remaining?.() ?? 0) !== 4) return null
  const singleAlbums = page(await request(new URL(`https://api.reccobeats.com/v1/track/${clue.candidate.id}/album`)))
  if (!singleAlbums) return null
  const singles = singleAlbums.filter((row) => exactSingleAlbum(row, recording, clue.candidate, clue.role, clue.work))
  const single = singles[0]
  if (singles.length !== 1 || !single) return null
  const singleDay = day(single.releaseDate)
  if (singleDay === null) return null
  const upc = barcode(single)
  if (
    !upc ||
    !appleSingleMatches(
      await lookupJapan(request, { upc }),
      recording,
      clue.candidate,
      clue.role,
      clue.work,
      upc,
      singleDay,
    )
  )
    return null
  const search = new URL('https://api.reccobeats.com/v1/album/search')
  search.search = new URLSearchParams({ searchText: recording.jp.collectionName as string, size: '25' }).toString()
  const originals = page(await request(search))
  if (!originals) return null
  const matchingOriginals = originals.filter((row) => exactOriginalAlbum(row, recording, clue.candidate))
  const original = matchingOriginals[0]
  if (matchingOriginals.length !== 1 || !original) return null
  const rosterUrl = new URL(`https://api.reccobeats.com/v1/album/${original.id as string}/track`)
  rosterUrl.searchParams.set('size', '50')
  const roster = page(await request(rosterUrl))
  return roster && originalRoster(roster, recording, clue.candidate, original.id as string) ? clue.candidate.url : null
}
