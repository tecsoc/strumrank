import {
  catalogRequest,
  identifyRecording,
  isRow,
  matchAlbum,
  matchTrack,
  type Recording,
  type RequestJson,
  strict,
  type TrackInput,
} from './spotify-catalog'

export { extractAppleMusicTrackIds, hasAppleMusicTrackId } from './spotify-identity'

const CLICK_TIMEOUT_MS = 3_000
const REGISTRATION_TIMEOUT_MS = 12_000
const isAscii = (value: string) => /^\p{ASCII}+$/u.test(value)
type Candidate = NonNullable<ReturnType<typeof matchTrack>>

function searchTerms(recording: Recording) {
  const { jp, aliasTitle } = recording
  const terms = [jp.trackName]
  if (aliasTitle && strict(aliasTitle) !== strict(jp.trackName)) terms.push(aliasTitle)
  return new Set(
    terms.map((term) => term.replace(/[！!？?。、，,.]+$/u, '').trim()).filter((term) => [...term].length >= 3),
  )
}

function sameRecording(a: Candidate, b: Candidate) {
  return a.isrc === b.isrc && a.artist.id === b.artist.id && a.duration === b.duration
}

// 先頭の候補を採用しない。日本語・英語の両方で見えた競合を、歌手の絞り込み後も覚えておく。
async function findTrack(recording: Recording, request: RequestJson, registration: boolean) {
  const artist = recording.aliasArtist || recording.jp.artistName
  const canFilter = isAscii(artist) && [...artist].length >= 3
  const seen = new Map<string, Candidate>()
  const eligible = new Map<string, Candidate>()
  let searches = 0
  for (const term of searchTerms(recording)) {
    let filter = canFilter && isAscii(term)
    for (;;) {
      if (searches >= 2) return null
      searches++
      const url = new URL('https://api.reccobeats.com/v1/track/search')
      url.search = new URLSearchParams({ searchText: term, size: '25' }).toString()
      if (filter) url.searchParams.set('artist', artist)
      const data = await request(url)
      if (
        !isRow(data) ||
        !Array.isArray(data.content) ||
        typeof data.totalPages !== 'number' ||
        !Number.isSafeInteger(data.totalPages) ||
        data.totalPages < 0 ||
        (data.totalPages === 0 && data.content.length)
      ) {
        throw new Error('invalid search result')
      }
      for (const row of data.content) {
        const candidate = matchTrack(row, recording)
        if (!candidate) continue
        const previous = seen.get(candidate.id)
        if (
          previous &&
          (!sameRecording(candidate, previous) ||
            candidate.url !== previous.url ||
            candidate.title !== previous.title ||
            candidate.artist.name !== previous.artist.name)
        )
          throw new Error('conflicting recording')
        seen.set(candidate.id, candidate)
        if (registration && seen.size > 1) throw new Error('ambiguous registration')
        if (data.totalPages <= 1) eligible.set(candidate.id, candidate)
      }
      if (data.totalPages <= 1) break
      if (filter || !canFilter) return null
      filter = true
    }
  }
  const candidates = [...eligible.values()]
  const first = candidates[0]
  // クリック時だけ同一 ISRC・歌手・長さの再収録を許し、該当アルバムに収録されたものを開く。
  if (!first || candidates.length > 4 || [...seen.values()].some((candidate) => !sameRecording(first, candidate)))
    return null
  for (const candidate of candidates) {
    const data = await request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`))
    if (!isRow(data) || !Array.isArray(data.content)) return null
    if (data.content.some((row) => matchAlbum(row, recording)?.artist.id === candidate.artist.id)) return candidate.url
  }
  return null
}

async function resolve(
  input: TrackInput,
  registration: boolean,
  signal: AbortSignal | undefined,
  fetcher: typeof fetch,
  timeoutMs: number,
) {
  if (signal?.aborted || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return null
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, Math.min(timeoutMs, 15_000))
  try {
    const request = catalogRequest(controller.signal, fetcher)
    const recording = await identifyRecording(input, request)
    if (!recording || controller.signal.aborted) return null
    const track = await findTrack(recording, request, registration)
    if (track || !registration || controller.signal.aborted || !recording.canCheckUpc) return track
    const { findAlbumTrack } = await import('./spotify-album-resolver')
    return await findAlbumTrack(recording, request)
  } catch {
    // 曖昧な結果や制限、通信障害はすべて未確定。自動再試行も登録処理の失敗も発生させない。
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export function resolveSpotifyTrack(
  input: TrackInput,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = CLICK_TIMEOUT_MS,
) {
  return resolve(input, false, signal, fetcher, timeoutMs)
}

export function resolveSpotifyForRegistration(
  input: TrackInput,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = REGISTRATION_TIMEOUT_MS,
) {
  return resolve(input, true, signal, fetcher, timeoutMs)
}
