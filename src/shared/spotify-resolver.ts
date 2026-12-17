import { safeSpotifyTrackUrl } from './links'
import {
  type Candidate,
  catalogRequest,
  DURATION_TOLERANCE_MS,
  identifyRecording,
  isAscii,
  isRow,
  jpAvailable,
  matchAlbum,
  matchTrack,
  matchTrackArtistEdition,
  matchTrackForTiming,
  matchTrackFromRelease,
  matchTrackIdentity,
  type Recording,
  type RequestJson,
  type Row,
  sameCandidate,
  strict,
  type TrackInput,
  text,
  trackSearchTerm,
  trackSearchUrl,
} from './spotify-catalog'
import { localizedSearchCandidate } from './spotify-localized-release'
import { type RegionalEvidence, regionalEvidence, sameRegionalEvidence } from './spotify-regional-recording'
import { releaseVariant, variantCandidates } from './spotify-release-variant'

export { extractAppleMusicTrackIds, hasAppleMusicTrackId } from './spotify-identity'

const CLICK_TIMEOUT_MS = 3000
const REGISTRATION_TIMEOUT_MS = 12000
function searchTerms(recording: Recording) {
  const { jp, aliasTitle } = recording
  const terms = [jp.trackName]
  if (aliasTitle && strict(aliasTitle) !== strict(jp.trackName)) terms.push(aliasTitle)
  return new Set(terms.map(trackSearchTerm).filter(Boolean))
}
function sameRecording(a: Candidate, b: Candidate) {
  return a.isrc === b.isrc && a.artist.id === b.artist.id && a.duration === b.duration
}
async function resolvePagedJapaneseSingle(
  candidate: Candidate,
  recording: Recording,
  term: string,
  request: RequestJson,
) {
  const retry = trackSearchUrl(term, recording.jp.artistName)
  const result = parseSearch(await request(retry))
  if (result.paged) return null
  const confirmed = new Map<string, Candidate>()
  for (const row of result.items) {
    const match = matchTrack(row, recording)
    if (!match) continue
    const previous = confirmed.get(match.id)
    if (previous && !sameCandidate(previous, match)) return null
    confirmed.set(match.id, match)
  }
  const repeated = confirmed.get(candidate.id)
  if (confirmed.size !== 1 || !repeated || !sameCandidate(repeated, candidate)) return null
  return confirmJapaneseSingle(candidate, recording, request)
}
function canVerifyConflictingCompilation(candidates: Candidate[], recording: Recording, paged: boolean) {
  const [first, second] = candidates
  return (
    !paged &&
    recording.compilation &&
    recording.canVerifyEdition &&
    candidates.length === 2 &&
    !!first &&
    !!second &&
    first.artist.id === second.artist.id &&
    first.artist.name === second.artist.name &&
    first.title === second.title &&
    first.duration === second.duration &&
    first.isrc !== second.isrc &&
    Math.abs(first.duration - recording.jp.trackTimeMillis) <= 1 &&
    Math.abs(second.duration - recording.jp.trackTimeMillis) <= 1
  )
}
function isJapaneseSingleCandidate(candidate: Candidate, recording: Recording, term: string) {
  return (
    recording.trackCount === 1 &&
    !recording.compilation &&
    recording.canVerifyEdition &&
    recording.canCheckUpc &&
    strict(term) === strict(recording.jp.trackName) &&
    [...recording.jp.artistName].length >= 3 &&
    candidate.artist.name === strict(recording.jp.artistName) &&
    strict(candidate.title) === strict(recording.jp.trackName) &&
    Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 1
  )
}
async function byEdition(recording: Recording, candidates: Candidate[], request: RequestJson) {
  if (!recording.canVerifyEdition || !candidates.length || candidates.length > 2) return null
  const { findEditionTrack } = await import('./spotify-album-resolver')
  return findEditionTrack(recording, candidates, request)
}
async function byOriginalRelease(recording: Recording, candidates: Candidate[], request: RequestJson) {
  if (!recording.canCheckUpc || !recording.canVerifyEdition || !candidates.length || candidates.length > 25) return null
  const { findOriginalRelease } = await import('./spotify-album-resolver')
  return findOriginalRelease(recording, candidates, request)
}
async function confirmJapaneseSingle(candidate: Candidate, recording: Recording, request: RequestJson) {
  const data = await request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`))
  if (
    !recording.canVerifyEdition ||
    !recording.canCheckUpc ||
    !isRow(data) ||
    data.totalPages !== 1 ||
    !Array.isArray(data.content) ||
    !data.content.every(isRow)
  )
    return null
  const matchingAlbums = data.content.filter((row) => {
    const album = matchAlbum(row, recording)
    return (
      album &&
      row.releaseDateFormat === 'day' &&
      album.released === recording.released &&
      row.totalTracks === 1 &&
      album.artist.id === candidate.artist.id &&
      album.artist.name === candidate.artist.name
    )
  })
  return matchingAlbums.length === 1 ? candidate.url : null
}
function parseSearch(data: unknown) {
  if (
    !isRow(data) ||
    !Array.isArray(data.content) ||
    !data.content.every(isRow) ||
    typeof data.totalPages !== 'number' ||
    !Number.isSafeInteger(data.totalPages) ||
    data.totalPages < 0 ||
    (data.totalPages === 0 && data.content.length)
  )
    throw new Error('invalid search result')
  return { items: data.content, paged: data.totalPages > 1 }
}
async function findTrack(recording: Recording, request: RequestJson, registration: boolean) {
  if (recording.jp.artistName.includes('×')) {
    const { findDuet } = await import('./spotify-album-resolver')
    const duet = await findDuet(recording, request)
    if (duet !== undefined) return duet
  }
  const artist = recording.aliasArtist || recording.jp.artistName
  const canFilter =
    (!recording.requiresEdition || (registration && !recording.compilation && recording.videos.length > 0)) &&
    isAscii(artist) &&
    [...artist].length >= 3
  const seen = new Map<string, Candidate>()
  const fromRelease = new Map<string, Candidate>()
  const timed = new Map<string, Candidate>()
  let fromComplete = false
  let timingInvalid = false
  let artistEdition: Candidate | null = null
  let artistEditionComplete = false
  let artistEditionAmbiguous = false
  const eligible = new Map<string, Candidate>()
  let searches = 0
  let emptyFirstTrackSearch = false
  let completeFilteredSearch = false
  let conflictingRecordings = false
  let localizedCandidate: Candidate | null = null
  let localizedAmbiguous = false
  let deferredLocalized: Candidate | null = null
  let deferredAligned: Candidate[] | null = null
  let deferredConflict = false
  let alignedFirst: { items: Row[]; paged: boolean } | null = null
  const termsToSearch = searchTerms(recording)
  const variant = registration ? releaseVariant(recording) : null
  let variantFirst: Row[] | null = null
  let variantFirstPaged = false
  let regional: RegionalEvidence | null = null
  let regionalTerm = ''
  let regionalFiltered = false
  const byRegion = async () => {
    if (!regional) return null
    if (regional.mode !== 'partial' && !regionalFiltered) {
      if (!canFilter || searches >= 2 || (request.remaining?.() ?? 0) < (regional.mode === 'foreign' ? 4 : 3))
        return null
      searches++
      const retry = trackSearchUrl(regionalTerm, artist)
      const result = parseSearch(await request(retry))
      const confirmed = result.paged ? null : regionalEvidence(result.items, recording)
      if (!confirmed || !sameRegionalEvidence(regional, confirmed)) return null
    }
    const { findRegionalRelease } = await import('./spotify-album-resolver')
    return findRegionalRelease(recording, regional, request)
  }
  const noTrack = async () => {
    if (!seen.size && registration && fromRelease.size) {
      if (!fromComplete || fromRelease.size !== 1) return null
      const { findFromRelease } = await import('./spotify-album-resolver')
      const candidate = fromRelease.values().next().value
      return candidate ? findFromRelease(recording, candidate, request) : null
    }
    if (!seen.size && registration && artistEditionAmbiguous) return null
    if (!seen.size && registration && artistEdition) {
      if (!artistEditionComplete) return null
      return byEdition(recording, [artistEdition], request)
    }
    if (!seen.size && registration && (deferredLocalized || deferredAligned)) {
      if (deferredConflict || (deferredLocalized && deferredAligned) || (request.remaining?.() ?? 0) < 3) return null
      if (deferredLocalized) {
        const { findLocalizedRelease } = await import('./spotify-album-resolver')
        return findLocalizedRelease(recording, deferredLocalized, request)
      }
      if (deferredAligned) {
        const { findAlignedRelease } = await import('./spotify-album-resolver')
        return findAlignedRelease(recording, deferredAligned, request)
      }
    }
    if (seen.size || !registration || !recording.canCheckUpc) return null
    const { findAlbumTrack } = await import('./spotify-album-resolver')
    return findAlbumTrack(recording, request, emptyFirstTrackSearch && searches === 1)
  }
  terms: for (const term of termsToSearch) {
    let filter = canFilter && isAscii(term)
    for (;;) {
      if (searches >= 2) {
        if (
          registration &&
          completeFilteredSearch &&
          seen.size === 1 &&
          eligible.size === 1 &&
          [...seen.keys()].every((id) => eligible.has(id)) &&
          !conflictingRecordings
        )
          break terms
        return noTrack()
      }
      searches++
      const url = trackSearchUrl(term, filter ? artist : undefined)
      const searchData = await request(url)
      const { items, paged } = parseSearch(searchData)
      if (searches === 1)
        emptyFirstTrackSearch =
          items.length === 0 &&
          !paged &&
          recording.trackCount === 1 &&
          registration &&
          recording.canVerifyEdition &&
          recording.canCheckUpc
      else emptyFirstTrackSearch = false
      completeFilteredSearch = filter && !paged
      if (registration && searches === 2 && paged && (filter || deferredLocalized || deferredAligned)) return null
      if (
        registration &&
        searches === 1 &&
        recording.trackCount >= 10 &&
        recording.trackCount <= 50 &&
        recording.canCheckUpc &&
        recording.canVerifyEdition
      )
        alignedFirst = { items, paged }
      if (registration && searches === 1 && !filter && !paged && !localizedAmbiguous) {
        for (const row of items) {
          const alternate = localizedSearchCandidate(row, recording)
          if (!alternate) continue
          if (localizedCandidate && !sameCandidate(localizedCandidate, alternate)) localizedAmbiguous = true
          else localizedCandidate = alternate
        }
      }
      if (variant && !variantFirst) {
        variantFirst = items
        variantFirstPaged = paged
      }
      if (registration && !paged) {
        regional = regionalEvidence(items, recording)
        regionalTerm = term
        regionalFiltered = filter
      }
      for (const row of items) {
        if (registration && recording.canCheckUpc) {
          const from = matchTrackFromRelease(row, recording)
          if (from) {
            const previous = fromRelease.get(from.id)
            if (previous && !sameCandidate(previous, from)) return null
            fromRelease.set(from.id, from)
            if (!paged) fromComplete = true
          }
          if (
            text(row.trackTitle) &&
            recording.titles.has(strict(row.trackTitle)) &&
            jpAvailable(row.availableCountries) &&
            Array.isArray(row.artists) &&
            row.artists.length === 1 &&
            isRow(row.artists[0]) &&
            text(row.artists[0].name) &&
            recording.artists.has(strict(row.artists[0].name))
          ) {
            const candidate = matchTrackForTiming(row, recording)
            const previous = candidate && timed.get(candidate.id)
            if (!candidate || (previous && !sameCandidate(previous, candidate))) timingInvalid = true
            else timed.set(candidate.id, candidate)
          }
        }
        const candidate = matchTrack(row, recording)
        if (!candidate) {
          if (registration) {
            const alternate = matchTrackArtistEdition(row, recording)
            if (alternate) {
              const regularWithId = seen.get(alternate.id)
              if (regularWithId && !sameCandidate(regularWithId, alternate)) return null
              if (artistEdition && artistEdition.id !== alternate.id) artistEditionAmbiguous = true
              else if (!artistEdition || !sameCandidate(artistEdition, alternate)) {
                if (artistEdition) return null
                artistEdition = alternate
              }
              if (!paged && artistEdition?.id === alternate.id) artistEditionComplete = true
            }
          }
          continue
        }
        for (const prior of [...(deferredLocalized ? [deferredLocalized] : []), ...(deferredAligned ?? [])]) {
          if (prior.isrc !== candidate.isrc) return null
          if (prior.id !== candidate.id && prior.url !== candidate.url) continue
          if (
            prior.id !== candidate.id ||
            prior.url !== candidate.url ||
            prior.isrc !== candidate.isrc ||
            prior.duration !== candidate.duration ||
            prior.artist.id !== candidate.artist.id ||
            prior.artist.href !== candidate.artist.href ||
            (prior.artist.name !== candidate.artist.name && !prior.artist.href)
          )
            return null
        }
        const previous = seen.get(candidate.id)
        if (previous && !sameCandidate(previous, candidate)) return null
        const alternateWithId = artistEdition?.id === candidate.id ? artistEdition : null
        if (alternateWithId && !sameCandidate(alternateWithId, candidate)) return null
        if ([...seen.values()].some((other) => !sameRecording(other, candidate))) conflictingRecordings = true
        seen.set(candidate.id, candidate)
        if (seen.size > (registration ? 25 : 4)) return null
        if (!paged) eligible.set(candidate.id, candidate)
      }
      if (searches === 2 && !seen.size && (deferredLocalized || deferredAligned) && recording.aliasTitle) {
        const prior = deferredLocalized ?? deferredAligned?.[0]
        for (const row of items) {
          if (
            !text(row.trackTitle) ||
            strict(row.trackTitle as string) !== strict(recording.aliasTitle) ||
            !jpAvailable(row.availableCountries) ||
            !Array.isArray(row.artists) ||
            !isRow(row.artists[0]) ||
            !text(row.artists[0].name) ||
            !recording.artists.has(strict(row.artists[0].name as string))
          )
            continue
          const alternate = matchTrackIdentity(row, recording)
          if (!alternate || alternate.isrc !== prior?.isrc) {
            deferredConflict = true
            continue
          }
          for (const candidate of [...(deferredLocalized ? [deferredLocalized] : []), ...(deferredAligned ?? [])]) {
            if (candidate.id !== alternate.id && candidate.url !== alternate.url) continue
            if (
              candidate.id !== alternate.id ||
              candidate.url !== alternate.url ||
              candidate.duration !== alternate.duration ||
              candidate.artist.id !== alternate.artist.id ||
              candidate.artist.href !== alternate.artist.href
            )
              deferredConflict = true
          }
        }
      }
      if (
        registration &&
        searches === 1 &&
        strict(term) === strict(recording.jp.trackName) &&
        !seen.size &&
        recording.canCheckUpc &&
        recording.canVerifyEdition &&
        recording.trackCount >= 3 &&
        items.some((row) => text(row.trackTitle) && /\sfrom\s/iu.test(row.trackTitle as string)) &&
        (request.remaining?.() ?? 0) === 4
      ) {
        const { findSoundtrack } = await import('./spotify-soundtrack')
        const soundtrack = await findSoundtrack(recording, items, request)
        if (soundtrack) return soundtrack
      }
      if (
        searches === 1 &&
        !paged &&
        strict(term) === strict(recording.jp.trackName) &&
        recording.trackCount === 1 &&
        recording.canCheckUpc &&
        recording.canVerifyEdition
      ) {
        const { findExactTimedSingle } = await import('./spotify-album-resolver')
        const completeTrackSearch =
          isRow(searchData) &&
          searchData.totalPages === 1 &&
          searchData.totalElements === items.length &&
          items.length <= 25 &&
          (searchData.page === undefined || searchData.page === 0) &&
          (searchData.number === undefined || searchData.number === 0) &&
          (searchData.size === undefined || searchData.size === 25)
        const single = await findExactTimedSingle(
          recording,
          items,
          request,
          completeTrackSearch,
          registration && conflictingRecordings,
        )
        if (single !== undefined) return single
      }
      if (
        registration &&
        searches === 2 &&
        !paged &&
        !seen.size &&
        recording.aliasTitle &&
        strict(term) === strict(recording.aliasTitle) &&
        recording.trackCount === 1
      ) {
        const { findTimedSingle } = await import('./spotify-album-resolver')
        const single = await findTimedSingle(recording, items, request)
        if (single) return single
      }
      if (
        registration &&
        paged &&
        seen.size >= 3 &&
        seen.size <= 25 &&
        [...timed.values()].some(
          (candidate) => Math.abs(candidate.duration - recording.jp.trackTimeMillis) > DURATION_TOLERANCE_MS,
        )
      ) {
        const original = await byOriginalRelease(recording, [...seen.values()], request)
        if (original) return original
      }
      if (
        registration &&
        !timingInvalid &&
        timed.size >= 2 &&
        timed.size <= 25 &&
        [...timed.values()].some(
          (candidate) => Math.abs(candidate.duration - recording.jp.trackTimeMillis) > DURATION_TOLERANCE_MS,
        )
      ) {
        const { findTimedRelease } = await import('./spotify-album-resolver')
        const resolved = await findTimedRelease(recording, [...timed.values()], request)
        if (resolved) return resolved
      }
      if (registration && paged && !filter && seen.size === 1) {
        const candidate = seen.values().next().value
        if (candidate && isJapaneseSingleCandidate(candidate, recording, term)) {
          if (searches >= 2) return null
          searches++
          return resolvePagedJapaneseSingle(candidate, recording, term, request)
        }
      }
      const pageCandidates = [...seen.values()]
      const totalElements =
        isRow(searchData) && typeof searchData.totalElements === 'number' ? searchData.totalElements : 0
      if (
        registration &&
        request.backgroundProof &&
        searches === 1 &&
        !filter &&
        paged &&
        recording.trackCount === 1 &&
        term === recording.jp.trackName &&
        isRow(searchData) &&
        searchData.page === 0 &&
        searchData.size === 25 &&
        Number.isSafeInteger(totalElements) &&
        totalElements > 25 &&
        searchData.totalPages === Math.ceil(totalElements / 25) &&
        (searchData.number === undefined || searchData.number === 0) &&
        items.length === 25 &&
        pageCandidates.length >= 3 &&
        pageCandidates.length <= 25
      ) {
        const first = pageCandidates[0]
        const normalizedHrefs = items.map((row) => safeSpotifyTrackUrl(row.href))
        const identityCollision = pageCandidates.some(
          (candidate) =>
            items.filter(
              (row, index) =>
                (typeof row.id === 'string' && row.id.toLowerCase() === candidate.id.toLowerCase()) ||
                normalizedHrefs[index] === candidate.url,
            ).length !== 1,
        )
        const contradictory = items.some((row) => {
          const credits = row.artists
          if (
            !text(row.trackTitle) ||
            strict(row.trackTitle) !== strict(recording.jp.trackName) ||
            !jpAvailable(row.availableCountries) ||
            !Array.isArray(credits) ||
            !isRow(credits[0]) ||
            !text(credits[0].name) ||
            (credits[0].id !== first?.artist.id && !recording.artists.has(strict(credits[0].name)))
          )
            return false
          return (
            row.isrc !== first?.isrc ||
            credits[0].id !== first?.artist.id ||
            strict(credits[0].name) !== first?.artist.name ||
            credits[0].href !== first?.artist.href ||
            typeof row.durationMs !== 'number' ||
            !Number.isFinite(row.durationMs) ||
            Math.abs(row.durationMs - (first?.duration ?? 0)) > 1
          )
        })
        if (first && !identityCollision && !contradictory) {
          const { findRepeatedSingle } = await import('./spotify-album-resolver')
          const repeated = await findRepeatedSingle(recording, pageCandidates, request)
          if (repeated) return repeated
        }
      }
      if (registration && canVerifyConflictingCompilation(pageCandidates, recording, paged))
        return byEdition(recording, pageCandidates, request)
      if (registration && pageCandidates.length >= 3 && pageCandidates.length <= 25) {
        const original = await byOriginalRelease(recording, pageCandidates, request)
        if (original) return original
        return regional?.mode === 'partial' ? byRegion() : null
      }
      if (registration && pageCandidates.length > 2) return null
      if (conflictingRecordings && registration) return null
      if (
        registration &&
        (recording.requiresEdition || seen.size > 1 || (paged && seen.size && recording.canVerifyEdition))
      )
        return byEdition(recording, [...seen.values()], request)
      if (
        registration &&
        localizedCandidate &&
        !localizedAmbiguous &&
        !seen.size &&
        !fromRelease.size &&
        !artistEdition &&
        searches === 1 &&
        !paged
      ) {
        if (termsToSearch.size > 1) deferredLocalized = localizedCandidate
        else {
          const { findLocalizedRelease } = await import('./spotify-album-resolver')
          return findLocalizedRelease(recording, localizedCandidate, request)
        }
      }
      if (
        variant &&
        variantFirst &&
        !paged &&
        !seen.size &&
        !fromRelease.size &&
        !artistEdition &&
        (variant.kind === 'double'
          ? searches === 1 && !variantFirstPaged
          : searches === 1 || (searches === 2 && variantFirstPaged && filter))
      ) {
        const first = variantCandidates(variantFirst, recording, variant)
        const matches = variantCandidates([...variantFirst, ...items], recording, variant)
        const candidates = matches?.filter(
          (candidate) => Math.abs(candidate.duration - recording.jp.trackTimeMillis) <= 2000,
        )
        if (
          first?.length &&
          matches &&
          matches.length >= (variant.kind === 'double' ? 3 : 2) &&
          candidates?.length &&
          (variant.kind !== 'double' || matches.length === 3)
        ) {
          const { findVariantRelease } = await import('./spotify-album-resolver')
          const resolved = await findVariantRelease(
            recording,
            variant,
            candidates,
            new Set(first.map((c) => c.id)),
            request,
          )
          if (resolved) return resolved
        }
      }
      // 日本語と歌手指定の検索で地域差が確定した場合、別表記の 3 回目を待たず通常の盤照合へ進む。
      if (
        registration &&
        !paged &&
        filter &&
        searches >= 2 &&
        regional?.mode === 'reissues' &&
        seen.size === 1 &&
        !conflictingRecordings
      )
        break terms
      if (!paged && registration && !seen.size && !fromRelease.size && !artistEdition && regional?.mode === 'foreign')
        return byRegion()
      if (
        registration &&
        alignedFirst &&
        !paged &&
        !seen.size &&
        !fromRelease.size &&
        !artistEdition &&
        ((searches === 1 && !filter && !alignedFirst.paged) || (searches === 2 && filter && alignedFirst.paged)) &&
        items.filter(
          (row) =>
            text(row.trackTitle) &&
            strict(row.trackTitle as string) === strict(recording.jp.trackName) &&
            Array.isArray(row.artists) &&
            isRow(row.artists[0]) &&
            text(row.artists[0].name) &&
            recording.artists.has(strict(row.artists[0].name as string)),
        ).length >= 2
      ) {
        const { alignedCandidates, sameAlignedCandidates } = await import('./spotify-aligned-album')
        const candidates = alignedCandidates(items, recording)
        const first = searches === 2 ? alignedCandidates(alignedFirst.items, recording) : candidates
        if (candidates && first && sameAlignedCandidates(first, candidates)) {
          if (searches === 1 && termsToSearch.size > 1) deferredAligned = candidates
          else {
            const { findAlignedRelease } = await import('./spotify-album-resolver')
            return findAlignedRelease(recording, candidates, request)
          }
        }
      }
      if (!paged) break
      if (filter || !canFilter) return noTrack()
      filter = true
    }
  }
  if (conflictingRecordings) return null
  if (!seen.size) return noTrack()
  for (const candidate of eligible.values()) {
    const data = await request(new URL(`https://api.reccobeats.com/v1/track/${candidate.id}/album`))
    if (!isRow(data) || !Array.isArray(data.content)) return null
    if (data.content.some((row) => matchAlbum(row, recording)?.artist.id === candidate.artist.id)) return candidate.url
    const hasEditionAlbum =
      registration && data.content.some((row) => matchAlbum(row, recording, true)?.artist.id === candidate.artist.id)
    if (hasEditionAlbum) return byEdition(recording, [candidate], request)
    if (registration && seen.size === 1 && regional?.mode === 'reissues' && sameCandidate(regional.target, candidate)) {
      const recovered = await byRegion()
      if (recovered) return recovered
    }
    if (
      registration &&
      seen.size === 1 &&
      eligible.size === 1 &&
      recording.artists.has(candidate.artist.name) &&
      recording.canCheckUpc &&
      recording.canVerifyEdition
    )
      return byOriginalRelease(recording, [candidate], request)
  }
  return null
}
async function resolve(
  input: TrackInput,
  registration: boolean,
  signal: AbortSignal | undefined,
  fetcher: typeof fetch,
  timeoutMs: number,
  onBackgroundProof?: () => void,
  backgroundProof = true,
) {
  if (signal?.aborted || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return null
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, Math.min(timeoutMs, registration ? REGISTRATION_TIMEOUT_MS : CLICK_TIMEOUT_MS))
  try {
    const request = catalogRequest(controller.signal, fetcher)
    request.onBackgroundProof = onBackgroundProof
    request.backgroundProof = registration && backgroundProof
    const recording = await identifyRecording(input, request, registration)
    if (!recording || controller.signal.aborted) return null
    const track = await findTrack(recording, request, registration)
    return controller.signal.aborted ? null : track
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
  options?: { backgroundProof?: boolean; onBackgroundProof?: () => void },
) {
  return resolve(
    input,
    true,
    signal,
    fetcher,
    timeoutMs,
    options?.onBackgroundProof,
    options?.backgroundProof !== false,
  )
}
