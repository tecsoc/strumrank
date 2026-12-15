import {
  type Candidate,
  DURATION_TOLERANCE_MS,
  isRow,
  jpAvailable,
  matchTrackMetadata,
  type Recording,
  sameCandidate,
  strict,
  text,
} from './spotify-catalog'

export function sameRegionalArtist(a: Candidate['artist'], b: Candidate['artist']) {
  return (
    a.id === b.id &&
    a.name === b.name &&
    !!a.href &&
    a.href === b.href &&
    /^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/.test(a.href)
  )
}
// 配信国の形式と複数市場を確認する。JP を含む応答は海外盤の証拠にしない。
const majorMarkets = new Set(['US', 'CA', 'GB', 'FR', 'DE', 'AU'])
function foreignAvailability(value: unknown) {
  const entries = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  if (!entries.every((entry) => text(entry) && /^[A-Z]{2}$/u.test(entry.trim()) && entry.trim() !== 'JP')) return false
  const markets = new Set((entries as string[]).map((entry) => entry.trim()))
  return markets.size >= 2 && [...markets].some((market) => majorMarkets.has(market))
}
export type RegionalEvidence = {
  mode: 'foreign' | 'reissues' | 'partial'
  target: Candidate
  foreign?: Candidate
  candidates: Candidate[]
}
// 検索ページ内の同名・同一歌手をまとめ、ID と ISRC が衝突したら採用しない。
export function regionalEvidence(items: unknown[], recording: Recording): RegionalEvidence | null {
  if (
    !recording.canCheckUpc ||
    !recording.canVerifyEdition ||
    recording.compilation ||
    recording.videos.length ||
    recording.trackCount < 3 ||
    recording.trackCount > 50
  )
    return null
  const matches: { candidate: Candidate; jp: boolean; foreign: boolean }[] = []
  for (const item of items) {
    if (
      !isRow(item) ||
      !text(item.trackTitle) ||
      !recording.titles.has(strict(item.trackTitle)) ||
      !Array.isArray(item.artists) ||
      item.artists.length !== 1 ||
      !isRow(item.artists[0]) ||
      !text(item.artists[0].name) ||
      !recording.artists.has(strict(item.artists[0].name))
    )
      continue
    const candidate = matchTrackMetadata(item, recording)
    if (!candidate || !sameRegionalArtist(candidate.artist, candidate.artist)) return null
    matches.push({
      candidate,
      jp: jpAvailable(item.availableCountries),
      foreign: foreignAvailability(item.availableCountries),
    })
  }
  const first = matches[0]?.candidate
  if (
    !first ||
    matches.length < 2 ||
    matches.length > 25 ||
    new Set(matches.map(({ candidate }) => candidate.id)).size !== matches.length ||
    new Set(matches.map(({ candidate }) => candidate.url)).size !== matches.length ||
    !matches.every(
      ({ candidate }) =>
        sameRegionalArtist(first.artist, candidate.artist) &&
        candidate.isrc === first.isrc &&
        strict(candidate.title) === strict(first.title),
    )
  )
    return null
  const delta = (candidate: Candidate) => Math.abs(candidate.duration - recording.jp.trackTimeMillis)
  if (matches.length === 2) {
    const foreign = matches.find((entry) => !entry.jp && entry.foreign && delta(entry.candidate) <= 1)
    const target = matches.find(
      (entry) => entry.jp && delta(entry.candidate) > DURATION_TOLERANCE_MS && delta(entry.candidate) <= 1000,
    )
    if (foreign && target)
      return {
        mode: 'foreign',
        target: target.candidate,
        foreign: foreign.candidate,
        candidates: matches.map((entry) => entry.candidate),
      }
  }
  if (!matches.every((entry) => entry.jp)) return null
  if (matches.length >= 3 && matches.every(({ candidate }) => delta(candidate) <= 1))
    return { mode: 'partial', target: first, candidates: matches.map((entry) => entry.candidate) }
  const exact = matches.filter(({ candidate }) => delta(candidate) <= 1)
  if (
    exact.length === 1 &&
    exact[0] &&
    matches.every(
      ({ candidate }) =>
        delta(candidate) <= 1 || (delta(candidate) > DURATION_TOLERANCE_MS && delta(candidate) <= 2000),
    )
  )
    return { mode: 'reissues', target: exact[0].candidate, candidates: matches.map((entry) => entry.candidate) }
  return null
}
export function sameRegionalEvidence(a: RegionalEvidence, b: RegionalEvidence) {
  return (
    a.mode === b.mode &&
    sameCandidate(a.target, b.target) &&
    sameRegionalArtist(a.target.artist, b.target.artist) &&
    ((!a.foreign && !b.foreign) ||
      (!!a.foreign &&
        !!b.foreign &&
        sameCandidate(a.foreign, b.foreign) &&
        sameRegionalArtist(a.foreign.artist, b.foreign.artist)))
  )
}
