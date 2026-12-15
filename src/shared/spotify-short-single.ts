import {
  type Candidate,
  day,
  isRow,
  jpAvailable,
  matchTrack,
  type Recording,
  type RequestJson,
  type Row,
  strict,
  text,
  UUID,
} from './spotify-catalog'

export const shortSingleName = (name: string) => strict(name).replace(/\s+-\s+single$/u, '')
function page(data: unknown): Row[] | null {
  if (
    !isRow(data) ||
    data.totalPages !== 1 ||
    !Array.isArray(data.content) ||
    !data.content.every(isRow) ||
    !Number.isSafeInteger(data.totalElements) ||
    data.totalElements !== data.content.length
  )
    return null
  return data.content
}
function artistIdentity(row: Row, name: string) {
  return text(row.id) &&
    UUID.test(row.id) &&
    text(row.name) &&
    strict(row.name) === strict(name) &&
    text(row.href) &&
    /^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/u.test(row.href)
    ? { id: row.id, href: row.href }
    : null
}
function sameArtist(row: Row, name: string, artist: { id: string; href: string }) {
  const identity = artistIdentity(row, name)
  return !!identity && identity.id === artist.id && identity.href === artist.href
}
function shortArtist(recording: Recording) {
  const { jp, collection, aliasTitle, aliasArtist } = recording
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount !== 1 ||
    !text(jp.collectionName) ||
    !text(collection.collectionName) ||
    [...strict(jp.trackName)].length >= 3 ||
    [...shortSingleName(jp.collectionName)].length >= 3 ||
    !aliasTitle ||
    [...strict(aliasTitle)].length >= 3 ||
    strict(aliasTitle) !== strict(jp.trackName) ||
    shortSingleName(jp.collectionName) !== strict(jp.trackName) ||
    shortSingleName(collection.collectionName) !== strict(jp.trackName) ||
    day(jp.releaseDate) !== recording.released ||
    !/^[A-Za-z][A-Za-z ]*$/u.test(aliasArtist)
  )
    return null
  const name = aliasArtist.replace(/([a-z])([A-Z])/gu, '$1 $2')
  return name !== aliasArtist ? name : null
}
function matchingAlbum(row: Row, recording: Recording, name: string, artist: { id: string; href: string }) {
  return (
    text(row.id) &&
    UUID.test(row.id) &&
    text(row.name) &&
    shortSingleName(row.name) === strict(recording.jp.trackName) &&
    row.totalTracks === 1 &&
    jpAvailable(row.availableCountries) &&
    row.releaseDateFormat === 'day' &&
    day(row.releaseDate) === recording.released &&
    Array.isArray(row.artists) &&
    row.artists.length === 1 &&
    isRow(row.artists[0]) &&
    sameArtist(row.artists[0], name, artist)
  )
}
function sameNamedSingle(row: Row, recording: Recording, name: string, artist: { id: string; href: string }) {
  return (
    text(row.id) &&
    UUID.test(row.id) &&
    text(row.name) &&
    shortSingleName(row.name) === strict(recording.jp.trackName) &&
    row.totalTracks === 1 &&
    row.releaseDateFormat === 'day' &&
    day(row.releaseDate) === recording.released &&
    Array.isArray(row.artists) &&
    row.artists.length === 1 &&
    isRow(row.artists[0]) &&
    sameArtist(row.artists[0], name, artist)
  )
}
function consistentUpc(row: Row, recording: Recording) {
  const recco = row.upc ?? row.ean
  const apple = recording.collection.upc ?? recording.collection.ean
  if (recco == null || apple == null) return true
  if (
    typeof recco !== 'string' ||
    typeof apple !== 'string' ||
    !/^\d{8}$|^\d{12,14}$/u.test(recco) ||
    !/^\d{8}$|^\d{12,14}$/u.test(apple)
  )
    return false
  return (
    recco.padStart(14, '0') === apple.padStart(14, '0') &&
    (row.ean == null || (typeof row.ean === 'string' && row.ean.padStart(14, '0') === recco.padStart(14, '0')))
  )
}
function trackMatch(
  row: Row,
  recording: Recording,
  name: string,
  artist: { id: string; href: string },
  albumId: string,
): Candidate | null {
  if (row.reccoAlbumId !== undefined && row.reccoAlbumId !== albumId) return null
  const match = matchTrack(row, { ...recording, artists: new Set([strict(name)]) })
  return match &&
    strict(match.title) === strict(recording.jp.trackName) &&
    Math.abs(match.duration - recording.jp.trackTimeMillis) <= 1 &&
    match.artist.id === artist.id &&
    match.artist.href === artist.href
    ? match
    : null
}
// 短い曲名・盤名を検索 API に送らず、公式英語表記の歌手から一意にたどる。
export async function findShortSingle(recording: Recording, request: RequestJson) {
  const name = shortArtist(recording)
  if (!name || (request.remaining?.() ?? 0) < 4) return null
  const search = new URL('https://api.reccobeats.com/v1/artist/search')
  search.search = new URLSearchParams({ searchText: name, size: '25' }).toString()
  const artists = page(await request(search))
  const named = artists?.filter((row) => text(row.name) && strict(row.name) === strict(name))
  const namedArtist = named?.[0]
  if (named?.length !== 1 || !namedArtist) return null
  const artist = artistIdentity(namedArtist, name)
  if (!artist) return null
  const albumsUrl = new URL(`https://api.reccobeats.com/v1/artist/${artist.id}/album`)
  albumsUrl.search = new URLSearchParams({ size: '50', page: '0' }).toString()
  const albums = page(await request(albumsUrl))
  const namedReleases = albums?.filter((row) => sameNamedSingle(row, recording, name, artist))
  const namedRelease = namedReleases?.[0]
  if (
    namedReleases?.length !== 1 ||
    !namedRelease ||
    !matchingAlbum(namedRelease, recording, name, artist) ||
    !consistentUpc(namedRelease, recording) ||
    !text(namedRelease.id)
  )
    return null
  const albumId = namedRelease.id
  const tracksUrl = new URL(`https://api.reccobeats.com/v1/album/${albumId}/track`)
  tracksUrl.searchParams.set('size', '50')
  const tracks = page(await request(tracksUrl))
  const firstTrack = tracks?.[0]
  if (tracks?.length !== 1 || !firstTrack) return null
  const track = trackMatch(firstTrack, recording, name, artist, albumId)
  if (!track) return null
  const reverse = page(await request(new URL(`https://api.reccobeats.com/v1/track/${track.id}/album`)))
  const sameName = reverse?.filter((row) => sameNamedSingle(row, recording, name, artist))
  const reverseAlbum = sameName?.[0]
  return sameName?.length === 1 &&
    reverseAlbum?.id === albumId &&
    reverseAlbum &&
    matchingAlbum(reverseAlbum, recording, name, artist) &&
    consistentUpc(reverseAlbum, recording)
    ? track.url
    : null
}
