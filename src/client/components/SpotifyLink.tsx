import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type MouseEvent, useEffect, useRef, useState } from 'react'
import type { SongDetail } from '../../shared/api'
import { safeSpotifyTrackUrl, spotifySearchUrl } from '../../shared/links'
import { hasAppleMusicTrackId } from '../../shared/spotify-identity'
import { spotifyQuery, startSpotifyClick } from '../lib/spotify'

// スマホでもクリックの瞬間にタブを確保し、照合が終わってから行き先を決める。
function openWaitingTab(): Window | null {
  let tab: Window | null = null
  try {
    tab = window.open('about:blank', '_blank')
    if (!tab) return null
    tab.opener = null
    const doc = tab.document
    const meta = doc.createElement('meta')
    meta.name = 'referrer'
    meta.content = 'no-referrer'
    doc.head.appendChild(meta)
    doc.documentElement.lang = 'ja'
    doc.title = 'Spotify で確認中'
    doc.body.textContent = 'Spotify で曲を確認しています…'
    return tab
  } catch {
    tab?.close()
    return null
  }
}

function stillWaiting(tab: Window) {
  try {
    return !tab.closed && tab.location.href === 'about:blank'
  } catch {
    // 別サイトへ移動したタブには触れない。
    return false
  }
}

function visit(tab: Window | null, url: string) {
  if (tab) {
    if (!stillWaiting(tab)) return
    try {
      tab.location.replace(url)
      return
    } catch {
      if (!stillWaiting(tab)) return
      tab.close()
    }
  }
  // 新規タブをブロックするブラウザでは元のタブから開く。
  const link = document.createElement('a')
  link.href = url
  link.rel = 'noreferrer'
  link.click()
}

export function SpotifyLink({ song }: { song: SongDetail }) {
  const client = useQueryClient()
  const query = spotifyQuery(song)
  const { data } = useQuery({ ...query, enabled: false })
  const direct = safeSpotifyTrackUrl(song.spotifyUrl) ?? safeSpotifyTrackUrl(data)
  const search = spotifySearchUrl(song.title, song.artist)
  const [checking, setChecking] = useState(false)
  const pending = useRef<((destination: string | null) => void) | null>(null)

  useEffect(() => {
    const cancel = () => pending.current?.(null)
    window.addEventListener('pagehide', cancel)
    return () => {
      window.removeEventListener('pagehide', cancel)
      cancel()
    }
  }, [])

  useEffect(() => {
    if (direct) pending.current?.(direct)
  }, [direct])

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (direct || !hasAppleMusicTrackId(song.appleMusicUrl)) return
    event.preventDefault()
    if (pending.current) return

    const tab = openWaitingTab()
    setChecking(true)
    const lookup = startSpotifyClick(client, song)
    const finish = (destination: string | null) => {
      if (pending.current !== finish) return
      pending.current = null
      window.clearTimeout(timeout)
      if (!destination || destination === search) lookup.cancel()
      setChecking(false)
      if (destination) visit(tab, destination)
      else if (tab && stillWaiting(tab)) tab.close()
    }
    // 登録時のアルバム照合が続いていてもクリックでは長く待たせない。
    const timeout = window.setTimeout(() => finish(search), 3_000)
    pending.current = finish
    void lookup.result.then(
      (resolved) => finish(safeSpotifyTrackUrl(resolved) ?? search),
      () => finish(search),
    )
  }

  return (
    <a
      href={direct ?? search}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-10 items-center justify-center gap-3 rounded-[8px] border-2 border-ink px-3 text-sm font-bold hover:bg-line/50"
      onClick={handleClick}
      aria-busy={checking}
    >
      {/* Spotify 公式アイコンのサイズ・余白とライト／ダークの切り替えを維持する。 */}
      <picture>
        <source srcSet="/badges/spotify-icon-white.svg" media="(prefers-color-scheme: dark)" />
        <img src="/badges/spotify-icon-black.svg" alt="" width={24} height={24} className="size-6" />
      </picture>
      {checking ? 'Spotify で確認中…' : direct ? 'Spotify で聴く' : 'Spotify で探す'}
    </a>
  )
}
