import { describe, expect, it } from 'vitest'
import { safeSpotifyTrackUrl, spotifySearchUrl } from '../src/shared/links'

describe('Spotify の曲URL', () => {
  const track = '6MCjmGYlw6mQVWRFVgBRvB'
  it('共有リンクの地域指定と追跡パラメータを除く', () => {
    expect(safeSpotifyTrackUrl(`https://open.spotify.com/intl-ja/track/${track}?si=abc#extra`)).toBe(
      `https://open.spotify.com/track/${track}`,
    )
  })
  it.each([
    `https://open.spotify.com.evil.example/track/${track}`,
    `https://me@open.spotify.com/track/${track}`,
    `https://open.spotify.com:444/track/${track}`,
    `https://open.spotify.com/album/${track}`,
    `https://open.spotify.com/track/${track}/anything`,
    'javascript:alert(1)',
  ])('外部データの不正なURLを開かない %s', (url) => expect(safeSpotifyTrackUrl(url)).toBeNull())
})

describe('spotifySearchUrl', () => {
  const query = encodeURIComponent('夜に駆ける YOASOBI')

  it.each(['iPhone', 'iPad', 'iPod', 'Android'])('uses Spotify mobile results path for %s', (platform) => {
    expect(spotifySearchUrl('夜に駆ける', 'YOASOBI', `Mozilla/5.0 (${platform})`)).toBe(
      `https://open.spotify.com/search/results/${query}`,
    )
  })

  it('uses the desktop search path for desktop user agents', () => {
    expect(spotifySearchUrl('夜に駆ける', 'YOASOBI', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(
      `https://open.spotify.com/search/${query}`,
    )
  })
})
