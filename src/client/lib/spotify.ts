import { type QueryClient, queryOptions } from '@tanstack/react-query'
import type { RegisterSongInput } from '../../shared/api'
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
      const { resolveSpotifyForRegistration, resolveSpotifyTrack } = await import('../../shared/spotify-resolver')
      const track = { title, artist, appleMusicUrl }
      if (!registration) return resolveSpotifyTrack(track, signal)
      const result = registrationQueue.then(() => resolveSpotifyForRegistration(track))
      registrationQueue = result.catch(() => null)
      return result
    },
    staleTime: 30_000,
    retry: false,
    networkMode: 'always',
  })
}

export function prefetchRegisteredSpotify(client: QueryClient, id: number, song: RegisterSongInput) {
  if (extractAppleMusicTrackIds(song.appleMusicUrl)?.trackId !== String(song.itunesTrackId)) return
  // 結果はこのブラウザだけで使う。投票や詳細画面への移動を待たせない。
  void client.prefetchQuery(spotifyQuery({ ...song, id }, true))
}
