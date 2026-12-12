import { describe, expect, it } from 'vitest'
import { spotifySearchUrl } from '../src/shared/links'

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
