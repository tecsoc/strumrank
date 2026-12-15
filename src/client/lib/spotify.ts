import { type QueryClient, queryOptions } from '@tanstack/react-query'
import type { RegisterSongInput } from '../../shared/api'
import { safeSpotifyTrackUrl } from '../../shared/links'
import { extractAppleMusicTrackIds } from '../../shared/spotify-identity'

type Track = { id: number; title: string; artist: string; appleMusicUrl?: string | null }

let registrationQueue: Promise<unknown> = Promise.resolve()

// 同じ録音の登録直後にボタンを押したら、その照合を再利用する。閲覧だけでは問い合わせない。
export function spotifyQuery(song: Track, registration = false) {
  const { id, appleMusicUrl } = song
  const title = song.title.trim()
  const artist = song.artist.trim()
  return queryOptions({
    queryKey: ['spotify-track', id, title, artist, appleMusicUrl],
    queryFn: async (context) => {
      // 登録後の画面切り替えや StrictMode の再マウントで、登録用の照合まで中断しない。
      const signal = registration ? undefined : context.signal
      const { resolveSpotifyForRegistration } = await import('../../shared/spotify-resolver')
      const track = { title, artist, appleMusicUrl }
      if (!registration) return safeSpotifyTrackUrl(await resolveSpotifyForRegistration(track, signal, fetch, 3_000))
      const result = registrationQueue.then(() => resolveSpotifyForRegistration(track))
      registrationQueue = result.catch(() => null)
      return safeSpotifyTrackUrl(await result)
    },
    staleTime: (query) => (safeSpotifyTrackUrl(query.state.data) ? 30_000 : 0),
    retry: false,
    networkMode: 'always',
  })
}

// 初回クリックが開始した照合だけを中断する。登録直後に進行中の照合は画面遷移に巻き込まない。
export function startSpotifyClick(client: QueryClient, song: Track) {
  const query = spotifyQuery(song)
  const filter = { queryKey: query.queryKey, exact: true }
  const shared = client.isFetching(filter) > 0
  const result = client.fetchQuery(query)
  return {
    result,
    cancel() {
      if (!shared && client.isFetching(filter)) void client.cancelQueries(filter)
    },
  }
}

export function prefetchRegisteredSpotify(client: QueryClient, id: number, song: RegisterSongInput) {
  if (extractAppleMusicTrackIds(song.appleMusicUrl)?.trackId !== String(song.itunesTrackId)) return
  // 結果はこのブラウザだけで使う。投票や詳細画面への移動を待たせない。
  void client.prefetchQuery(spotifyQuery({ ...song, id }, true))
}
