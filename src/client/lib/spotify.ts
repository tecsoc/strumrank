import { hashKey, type QueryClient, queryOptions } from '@tanstack/react-query'
import type { RegisterSongInput } from '../../shared/api'
import { safeSpotifyTrackUrl } from '../../shared/links'
import { extractAppleMusicTrackIds } from '../../shared/spotify-identity'

type Track = { id: number; title: string; artist: string; appleMusicUrl?: string | null }

let registrationQueue: Promise<unknown> = Promise.resolve()
type RegistrationState = { queued: boolean; boundary: Promise<null>; resolveBoundary: () => void }
let pendingRegistrations = 0
const registrations = new WeakMap<QueryClient, Map<string, RegistrationState>>()

function registrationMap(client: QueryClient) {
  let map = registrations.get(client)
  if (!map) {
    map = new Map()
    registrations.set(client, map)
  }
  return map
}

// 同じ録音の登録直後にボタンを押したら、その照合を再利用する。閲覧だけでは問い合わせない。
export function spotifyQuery(song: Track, registration = false, registrationState?: RegistrationState) {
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
      if (!registration)
        return safeSpotifyTrackUrl(
          await resolveSpotifyForRegistration(track, signal, fetch, 3_000, { backgroundProof: false }),
        )
      const result = registrationQueue.then(() => {
        if (registrationState) registrationState.queued = false
        return resolveSpotifyForRegistration(track, undefined, fetch, undefined, {
          onBackgroundProof: () => {
            if (registrationState) registrationState.resolveBoundary()
          },
        })
      })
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
  const map = registrations.get(client)
  const state = map?.get(hashKey(query.queryKey))
  const filter = { queryKey: query.queryKey, exact: true }
  const shared = client.isFetching(filter) > 0
  if (state?.queued) return { result: Promise.resolve(null), cancel() {} }
  const queryResult = client.fetchQuery(query)
  const result = state ? Promise.race([queryResult, state.boundary]) : queryResult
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
  const registeredTrack = { ...song, id }
  const query = spotifyQuery(registeredTrack, true)
  const map = registrationMap(client)
  const key = hashKey(query.queryKey)
  if (map.has(key)) return
  let resolveBoundary = () => {}
  const boundary = new Promise<null>((resolve) => {
    resolveBoundary = () => resolve(null)
  })
  const state: RegistrationState = { queued: pendingRegistrations > 0, boundary, resolveBoundary }
  pendingRegistrations++
  map.set(key, state)
  void client.prefetchQuery(spotifyQuery(registeredTrack, true, state)).finally(() => {
    pendingRegistrations = Math.max(0, pendingRegistrations - 1)
    if (map.get(key) === state) map.delete(key)
  })
}
