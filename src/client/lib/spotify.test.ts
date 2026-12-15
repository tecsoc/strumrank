import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveSpotifyForRegistration } from '../../shared/spotify-resolver'
import { prefetchRegisteredSpotify, spotifyQuery, startSpotifyClick } from './spotify'

vi.mock('../../shared/spotify-resolver', () => ({
  resolveSpotifyForRegistration: vi.fn(),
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
    const click = startSpotifyClick(client, song)
    click.cancel()
    complete(url)
    await expect(click.result).resolves.toBe(url)
    expect(observer.getCurrentResult().data).toBe(url)
    expect(resolveSpotifyForRegistration).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('クリックは登録と同じ厳格な照合を3秒上限で実行し、成功した URL のみ再利用する', async () => {
    vi.mocked(resolveSpotifyForRegistration).mockResolvedValueOnce(url).mockResolvedValueOnce(null)
    await expect(client.fetchQuery(spotifyQuery(song))).resolves.toBe(url)
    await expect(client.fetchQuery(spotifyQuery(song))).resolves.toBe(url)
    expect(resolveSpotifyForRegistration).toHaveBeenCalledTimes(1)
    const [input, signal, , timeout] = vi.mocked(resolveSpotifyForRegistration).mock.calls[0] ?? []
    expect(input).toEqual({ title: song.title, artist: song.artist, appleMusicUrl: song.appleMusicUrl })
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(timeout).toBe(3_000)
    await expect(
      client.fetchQuery(spotifyQuery({ ...song, appleMusicUrl: 'https://music.apple.com/jp/song/test/124' })),
    ).resolves.toBeNull()
    expect(resolveSpotifyForRegistration).toHaveBeenCalledTimes(2)
  })

  it('画面を離れたらクリックで開始した通信だけを中断し、戻った後に再照合できる', async () => {
    vi.mocked(resolveSpotifyForRegistration)
      .mockImplementationOnce(
        (_, signal) =>
          new Promise((resolve) => {
            signal?.addEventListener('abort', () => resolve(null), { once: true })
          }),
      )
      .mockResolvedValueOnce(url)
    const click = startSpotifyClick(client, song)
    const stopped = click.result.catch(() => null)
    await vi.waitFor(() => expect(resolveSpotifyForRegistration).toHaveBeenCalledTimes(1))
    click.cancel()
    await expect(stopped).resolves.toBeNull()
    expect(vi.mocked(resolveSpotifyForRegistration).mock.calls[0]?.[1]?.aborted).toBe(true)
    await expect(startSpotifyClick(client, song).result).resolves.toBe(url)
    expect(resolveSpotifyForRegistration).toHaveBeenCalledTimes(2)
  })

  it('未確定や不正な URL は成功キャッシュとして再利用しない', async () => {
    vi.mocked(resolveSpotifyForRegistration)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('https://example.com/track/invalid')
      .mockResolvedValueOnce(url)
    await expect(client.fetchQuery(spotifyQuery(song))).resolves.toBeNull()
    await expect(client.fetchQuery(spotifyQuery(song))).resolves.toBeNull()
    await expect(client.fetchQuery(spotifyQuery(song))).resolves.toBe(url)
    expect(resolveSpotifyForRegistration).toHaveBeenCalledTimes(3)
  })
})
