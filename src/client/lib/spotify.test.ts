import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration, resolveSpotifyTrack } from '../../shared/spotify-resolver'
import { prefetchRegisteredSpotify, spotifyQuery } from './spotify'

vi.mock('../../shared/spotify-resolver', () => ({
  resolveSpotifyForRegistration: vi.fn(),
  resolveSpotifyTrack: vi.fn(),
}))

const song = {
  id: 1,
  itunesTrackId: 123,
  title: '花と猫！',
  artist: '歌手',
  appleMusicUrl: 'https://music.apple.com/jp/album/flowers/900?i=123',
}
const url = 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL'

describe('曲詳細の Spotify 照合', () => {
  const client = new QueryClient()
  afterEach(() => {
    client.clear()
    vi.resetAllMocks()
  })

  it('詳細表示と録音 ID の異なる登録では照合を開始しない', () => {
    const observer = new QueryObserver(client, { ...spotifyQuery(song), enabled: false })
    const unsubscribe = observer.subscribe(() => {})
    prefetchRegisteredSpotify(client, song.id, { ...song, itunesTrackId: 124 })
    expect(client.isFetching()).toBe(0)
    unsubscribe()
  })

  it('登録直後の再マウントやクリックで照合を中断・重複させない', async () => {
    let complete: (url: string) => void = () => {}
    vi.mocked(resolveSpotifyForRegistration).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    prefetchRegisteredSpotify(client, song.id, song)
    await vi.waitFor(() => expect(resolveSpotifyForRegistration).toHaveBeenCalledTimes(1))
    const observer = new QueryObserver(client, { ...spotifyQuery(song), enabled: false })
    observer.subscribe(() => {})()
    const unsubscribe = observer.subscribe(() => {})
    const click = client.fetchQuery(spotifyQuery(song))
    complete(url)
    await expect(click).resolves.toBe(url)
    expect(observer.getCurrentResult().data).toBe(url)
    expect(resolveSpotifyTrack).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('失敗を連打で再試行せず、別の録音をキャッシュと取り違えない', async () => {
    vi.mocked(resolveSpotifyTrack).mockResolvedValueOnce(null).mockResolvedValueOnce(url)
    await expect(client.fetchQuery(spotifyQuery(song))).resolves.toBeNull()
    await expect(client.fetchQuery(spotifyQuery(song))).resolves.toBeNull()
    await expect(
      client.fetchQuery(spotifyQuery({ ...song, appleMusicUrl: 'https://music.apple.com/jp/song/test/124' })),
    ).resolves.toBe(url)
    expect(resolveSpotifyTrack).toHaveBeenCalledTimes(2)
  })
})
