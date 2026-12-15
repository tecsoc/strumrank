import {
  type Candidate,
  catalogArtist,
  matchTrackForTiming,
  type Recording,
  type Row,
  sameCandidate,
  strict,
  text,
} from './spotify-catalog'
import { sameRegionalArtist } from './spotify-regional-recording'

// Apple の曲クレジットで確認したローマ字表記。表記の変換は Spotify の歌手 ID と対でのみ許可。
// https://music.apple.com/us/song/uchiagehanabi/1263790415
function matchesGuest(guest: string, artist: Candidate['artist']) {
  if (guest === '米津玄師')
    return (
      (artist.name === guest || artist.name === 'kenshi yonezu') &&
      artist.href === 'https://open.spotify.com/artist/1snhtMLeb2DYoMOcVbb8iB'
    )
  return artist.name === guest
}

// 盤の主歌手が明確で、表題の共演曲以外は同じ主歌手の単独曲に限る。
export function duetCredits(recording: Recording) {
  const { jp, collection, audio } = recording
  const [lead, guest, extra] = jp.artistName.split('×').map(strict)
  if (
    !lead ||
    !guest ||
    extra !== undefined ||
    lead === guest ||
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    !text(collection.artistName) ||
    strict(collection.artistName) !== lead ||
    !/^[\x20-\x7E]{3,100}$/.test(collection.artistName) ||
    [...jp.trackName].length < 3 ||
    audio.length < 3 ||
    audio.length > 50 ||
    new Set(audio.map((track) => strict(track.trackName))).size !== audio.length ||
    !audio.every(
      (track) => track.artistId === jp.artistId && (track.trackId === jp.trackId || strict(track.artistName) === lead),
    )
  )
    return null
  return { name: collection.artistName, guest, primary: { ...recording, artists: new Set([lead]) } }
}

type Credits = NonNullable<ReturnType<typeof duetCredits>>

// 両名を確認してから主歌手の ID を盤のクレジットと照合する。単独版や別の共演者は採用しない。
export function duetCandidate(row: Row, credits: Credits) {
  if (
    !Array.isArray(row.artists) ||
    row.artists.length !== 2 ||
    !text(row.trackTitle) ||
    strict(row.trackTitle) !== strict(credits.primary.jp.trackName)
  )
    return null
  const guest = catalogArtist(row.artists[1])
  const candidate = matchTrackForTiming({ ...row, artists: [row.artists[0]] }, credits.primary)
  if (
    !candidate ||
    !guest ||
    guest.id === candidate.artist.id ||
    guest.href === candidate.artist.href ||
    !matchesGuest(credits.guest, guest)
  )
    return null
  return { ...candidate, guest }
}

export function matchesDuetRoster(
  items: Row[],
  credits: Credits,
  target: Candidate,
  guest: Candidate['artist'],
  albumId: string,
) {
  const { audio, jp } = credits.primary
  if (
    items.length !== audio.length ||
    new Set(items.map((row) => row.id)).size !== items.length ||
    new Set(items.map((row) => row.href)).size !== items.length ||
    new Set(items.map((row) => row.isrc)).size !== items.length
  )
    return false
  const remaining = new Map(audio.map((track) => [strict(track.trackName), track]))
  for (const row of items) {
    if (!text(row.trackTitle) || (row.reccoAlbumId !== undefined && row.reccoAlbumId !== albumId)) return false
    const title = strict(row.trackTitle)
    const apple = remaining.get(title)
    if (!apple) return false
    remaining.delete(title)
    if (apple.trackId === jp.trackId) {
      const match = duetCandidate(row, credits)
      if (
        !match ||
        !sameCandidate(match, target) ||
        !sameRegionalArtist(match.artist, target.artist) ||
        !sameRegionalArtist(match.guest, guest)
      )
        return false
    } else {
      const side = matchTrackForTiming(row, { ...credits.primary, jp: apple, titles: new Set([title]) })
      if (
        !side ||
        Math.abs(side.duration - apple.trackTimeMillis) > 40 ||
        !sameRegionalArtist(side.artist, target.artist)
      )
        return false
    }
  }
  return remaining.size === 0
}
