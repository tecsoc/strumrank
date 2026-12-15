import { safeAppleMusicUrl } from './links'

export function sameAppleDisplayMetadata(left: string, right: string): boolean {
  const key = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
  const normalizedLeft = key(left)
  const normalizedRight = key(right)
  return normalizedLeft.length > 0 && normalizedRight.length > 0 && normalizedLeft === normalizedRight
}

export function extractAppleMusicTrackIds(
  value: string | null | undefined,
): { trackId: string; collectionId: string | null } | null {
  const safe = safeAppleMusicUrl(value)
  if (!safe) return null
  const url = new URL(safe)
  const queryIds = url.searchParams.getAll('i')
  const album = url.pathname.match(/^\/[a-z]{2}\/album\/[^/]+\/([1-9]\d{0,19})\/?$/i)
  const song = url.pathname.match(/^\/[a-z]{2}\/song\/[^/]+\/([1-9]\d{0,19})\/?$/i)
  if (queryIds.length > 1) return null
  if (queryIds.length && song) return null
  const trackId = queryIds[0] ?? song?.[1]
  if (!trackId || !/^[1-9]\d{0,19}$/.test(trackId)) return null
  if (!album && !song) return null
  return { trackId, collectionId: album?.[1] ?? null }
}

export function hasAppleMusicTrackId(value: string | null | undefined): boolean {
  return extractAppleMusicTrackIds(value) !== null
}
