// iTunes Search API はブラウザから直接呼ぶ（CORS 可）。
// Workers から呼ぶと共有 IP のため 429 になりやすく、利用者ごとの IP に分散させる狙いもある。
import { MAX_SONG_NAME_LENGTH, type RegisterSongInput } from '../../shared/api'
import { arePriceTitleVariants, isExcludedRecording, normalizeArtist, normalizeTitle } from '../../shared/normalize'

type ItunesTrack = {
  trackId: number
  trackName: string
  artistName: string
  collectionName?: string
  artworkUrl100?: string
  trackViewUrl?: string
  trackTimeMillis?: number
}

const MAX_CANDIDATES = 12

export type Candidate = RegisterSongInput & { key: string; albums: string[] }

function validName(name: string): boolean {
  return typeof name === 'string' && name.length <= MAX_SONG_NAME_LENGTH && name.trim().length > 0
}

export async function searchItunes(term: string, signal?: AbortSignal): Promise<Candidate[]> {
  const params = new URLSearchParams({
    term,
    country: 'jp',
    lang: 'ja_jp',
    // media=music は iOS で musics:// に転送されるため、entity のみ指定する。
    entity: 'song',
    limit: '30',
  })
  const res = await fetch(`https://itunes.apple.com/search?${params}`, { signal })
  if (!res.ok) throw new Error(res.status === 403 || res.status === 429 ? 'rate_limited' : 'search_failed')
  const { results } = (await res.json()) as { results: ItunesTrack[] }

  // 1曲でも文字数の上限を超えると照合全体が失敗するので、別表記をまとめる前に除く
  const eligible = results.filter(
    (track) => validName(track.trackName) && validName(track.artistName) && !isExcludedRecording(track.trackName),
  )
  const titleVariantsByTrack = new Map<number, { title: string; artist: string }[]>()
  for (let i = 0; i < eligible.length; i++) {
    const track = eligible[i]
    if (!track) continue
    for (let j = i + 1; j < eligible.length; j++) {
      const other = eligible[j]
      if (!other || normalizeArtist(track.artistName) !== normalizeArtist(other.artistName)) continue
      if (!arePriceTitleVariants(track.trackName, other.trackName)) continue
      titleVariantsByTrack.set(track.trackId, [
        ...(titleVariantsByTrack.get(track.trackId) ?? []),
        { title: other.trackName, artist: other.artistName },
      ])
      titleVariantsByTrack.set(other.trackId, [
        ...(titleVariantsByTrack.get(other.trackId) ?? []),
        { title: track.trackName, artist: track.artistName },
      ])
    }
  }

  // シングル/アルバム/ライブ等の録音違いは1件にまとめ、最初に出たものを代表にする
  const byKey = new Map<string, Candidate>()
  for (const t of eligible) {
    const titleVariants = titleVariantsByTrack.get(t.trackId)
    const relatedTitles = titleVariants?.map((variant) => variant.title) ?? []
    const key = `${normalizeArtist(t.artistName)}\u0000${normalizeTitle(t.trackName, relatedTitles)}`
    const existing = byKey.get(key)
    if (existing) {
      if (t.collectionName && !existing.albums.includes(t.collectionName)) existing.albums.push(t.collectionName)
      if (titleVariants) {
        const merged = new Map(
          [...(existing.titleVariants ?? []), ...titleVariants].map((variant) => [
            `${normalizeArtist(variant.artist)}\u0000${normalizeTitle(variant.title)}`,
            variant,
          ]),
        )
        existing.titleVariants = [...merged.values()].slice(0, 10)
      }
      continue
    }
    byKey.set(key, {
      key,
      itunesTrackId: t.trackId,
      title: t.trackName,
      artist: t.artistName,
      ...(titleVariants ? { titleVariants: titleVariants.slice(0, 10) } : {}),
      artworkUrl: t.artworkUrl100?.replace('100x100bb', '200x200bb'),
      appleMusicUrl: t.trackViewUrl,
      durationMs: t.trackTimeMillis,
      albums: t.collectionName ? [t.collectionName] : [],
    })
  }
  // 部分一致で関係の薄い曲も返るため、上位だけに絞る
  return [...byKey.values()].slice(0, MAX_CANDIDATES)
}
