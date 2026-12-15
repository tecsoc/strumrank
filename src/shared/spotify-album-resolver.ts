import {
  DURATION_TOLERANCE_MS,
  isAppleTrack,
  isRow,
  lookupJapan,
  matchAlbum,
  matchTrack,
  positive,
  type Recording,
  type RequestJson,
  strict,
  text,
  UUID,
} from './spotify-catalog'

const validUpc = (value: unknown): value is string => text(value) && /^(?=.*[1-9])\d{8,14}$/.test(value)
function singlePage(value: unknown) {
  if (!isRow(value) || value.totalPages !== 1 || !Array.isArray(value.content) || !value.content.every(isRow)) return []
  return value.content
}

// 逆引きした Apple の作品が元の作品と同じで、対象の録音が一つだけ存在することを確認する。
async function verifyUpc(recording: Recording, upc: string, request: RequestJson) {
  const { jp, trackCount, titles } = recording
  const rows = await lookupJapan(request, { upc })
  const collections = rows.filter((row) => row.wrapperType === 'collection')
  const collection = collections[0]
  if (
    !collection ||
    collections.length !== 1 ||
    (collection.upc != null && collection.upc !== upc) ||
    collection.collectionId !== jp.collectionId ||
    collection.artistId !== jp.artistId ||
    collection.trackCount !== trackCount
  )
    return null
  const tracks = rows.filter((row) => row.wrapperType === 'track' && row.collectionId === jp.collectionId)
  if (
    tracks.length !== trackCount ||
    !tracks.every(isAppleTrack) ||
    new Set(tracks.map((t) => t.trackId)).size !== trackCount
  )
    return null
  const candidates = tracks.filter(
    (t) =>
      titles.has(strict(t.trackName)) &&
      t.artistId === jp.artistId &&
      Math.abs(t.trackTimeMillis - jp.trackTimeMillis) <= DURATION_TOLERANCE_MS,
  )
  const target = candidates[0]
  if (
    candidates.length !== 1 ||
    !target ||
    target.trackId !== jp.trackId ||
    target.trackTimeMillis !== jp.trackTimeMillis ||
    strict(target.artistName) !== strict(jp.artistName) ||
    strict(target.trackName) !== strict(jp.trackName)
  )
    return null
  return tracks
}

/** 曲だけでは特定できないとき、登録処理に限って盤と全収録曲を突き合わせる。 */
export async function findAlbumTrack(recording: Recording, request: RequestJson) {
  const term = [...recording.albums].find((name) => [...name].length >= 3)
  if (!term || !recording.canCheckUpc || recording.trackCount > 50) return null
  const url = new URL('https://api.reccobeats.com/v1/album/search')
  url.search = new URLSearchParams({ searchText: term, size: '25' }).toString()
  const matches = singlePage(await request(url)).flatMap((row) => {
    const album = matchAlbum(row, recording)
    if (!album) return []
    const upc = validUpc(album.upc) ? album.upc : album.ean
    return validUpc(upc) ? [{ ...album, upc }] : []
  })
  const album = matches[0]
  if (matches.length !== 1 || !album) return null
  const tracks = await verifyUpc(recording, album.upc, request)
  if (!tracks) return null
  const items = singlePage(await request(new URL(`https://api.reccobeats.com/v1/album/${album.id}/track?size=50`)))
  if (items.length !== tracks.length || new Set(items.map((item) => item.id)).size !== items.length) return null

  // 全曲の長さを双方から照合。一つの曲が複数の行に対応する盤は採用しない。
  const used = new Set<number>()
  let target: ReturnType<typeof matchTrack> = null
  for (const item of items) {
    const duration = item.durationMs
    if (
      !positive(duration) ||
      !text(item.id) ||
      !UUID.test(item.id) ||
      !text(item.trackTitle) ||
      (item.reccoAlbumId !== undefined && item.reccoAlbumId !== album.id)
    )
      return null
    const near = tracks.filter((track) => Math.abs(track.trackTimeMillis - duration) <= DURATION_TOLERANCE_MS)
    const apple = near[0]
    if (near.length !== 1 || !apple || used.has(apple.trackId)) return null
    used.add(apple.trackId)
    if (apple.trackId !== recording.jp.trackId) {
      if (strict(item.trackTitle) !== strict(apple.trackName)) return null
      continue
    }
    target = matchTrack(item, recording)
    if (!target || target.artist.id !== album.artist.id || target.artist.name !== album.artist.name) return null
  }
  if (!target || items.filter((item) => item.isrc === target?.isrc).length !== 1) return null
  return target.url
}
