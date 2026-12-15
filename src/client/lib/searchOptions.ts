import type { ResolveResponse, SongSummary } from '../../shared/api'
import type { Candidate } from './itunes'

export type SearchOption =
  | { id: string; songId: number; track: SongSummary | Candidate }
  | { id: string; songId: null; track: Candidate }

/** 「登録済み」「追加」の順で表示する。照合前の候補はまだ追加できない。 */
export function searchOptions(songs: SongSummary[], candidates: Candidate[], resolved: ResolveResponse | undefined) {
  const registered = new Map<number, SearchOption>()
  const additions: SearchOption[] = []
  for (const track of songs) {
    registered.set(track.id, { id: `s${track.id}`, songId: track.id, track })
  }
  if (resolved) {
    for (const track of candidates) {
      const songId = resolved[track.itunesTrackId]
      if (songId === undefined) {
        additions.push({ id: `c${track.itunesTrackId}`, songId: null, track })
      } else if (!registered.has(songId)) {
        // 別の録音や表記で同じ曲が見つかったら、評価を表示できる登録済みの曲を優先する
        registered.set(songId, { id: `s${songId}`, songId, track })
      }
    }
  }
  return { registered: [...registered.values()], additions }
}
