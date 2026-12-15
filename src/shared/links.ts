// 外部サービスへの検索リンク。歌詞・コード譜の本文は自サイトに載せず、リンクだけにする。

function trustedUrl(value: unknown, hosts: readonly string[]): URL | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.includes(url.hostname)) {
      return null
    }
    return url
  } catch {
    return null
  }
}

export function safeAppleMusicUrl(value: unknown): string | null {
  return trustedUrl(value, ['music.apple.com', 'itunes.apple.com'])?.href ?? null
}

/** 音源そのもののURLだけに限定し、共有用のクエリ等は残さない。 */
export function safeSpotifyTrackUrl(value: unknown): string | null {
  const url = trustedUrl(value, ['open.spotify.com'])
  const match = url?.pathname.match(/^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?track\/([A-Za-z0-9]{22})\/?$/i)
  return match ? `https://open.spotify.com/track/${match[1]}` : null
}

export function spotifySearchUrl(
  title: string,
  artist: string,
  userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
): string {
  const mobile = /(iPhone|iPad|iPod|Android)/i.test(userAgent)
  const resultsPath = mobile ? 'results/' : ''
  return `https://open.spotify.com/search/${resultsPath}${encodeURIComponent(`${title} ${artist}`)}`
}

export function ufretSearchUrl(title: string): string {
  return `https://www.ufret.jp/search.php?key=${encodeURIComponent(title)}`
}

/** 楽譜サイトを横断して探せるよう、Google の検索結果へリンクする */
export function googleScoreSearchUrl(title: string, artist: string): string {
  return `https://www.google.com/search?${new URLSearchParams({ q: `${title} ${artist} 弾き語り 楽譜` })}`
}
