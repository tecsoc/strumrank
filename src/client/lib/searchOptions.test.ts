import { describe, expect, it, vi } from 'vitest'
import { MAX_SONG_NAME_LENGTH } from '../../shared/api'
import { type Candidate, searchItunes } from './itunes'
import { searchOptions } from './searchOptions'

const song = { id: 1, title: '糸', artist: '中島みゆき', artworkUrl: null, voteCount: 3, avgLevel: 2, likeCount: 4 }
const recording = (itunesTrackId: number, title: string): Candidate => ({
  itunesTrackId,
  title,
  artist: song.artist,
  key: title,
  albums: [],
})

describe('検索候補の選択', () => {
  it('登録できない曲名やアーティスト名が混ざっていても他の候補を残す', async () => {
    const longest = 'あ'.repeat(MAX_SONG_NAME_LENGTH)
    const results = [
      { trackId: 1, trackName: '糸', artistName: '　' },
      { trackId: 2, trackName: `${longest}い`, artistName: song.artist },
      { trackId: 3, trackName: '糸', artistName: `${longest}い` },
      { trackId: 4, trackName: longest, artistName: song.artist },
    ]
    vi.stubGlobal('fetch', async () => Response.json({ results }))
    try {
      const tracks = await searchItunes(song.artist)
      expect(tracks.map((track) => track.itunesTrackId)).toEqual([4])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('照合結果がない間は登録済みの曲だけを選べる', () => {
    const options = searchOptions([song], [recording(10, '糸 (Live)')], undefined)
    expect(options.registered.map((o) => o.track)).toEqual([song])
    expect(options.additions).toEqual([])
  })

  it('別の録音で見つかった同じ曲をまとめ、新しい曲だけを追加できる', () => {
    const tracks = [
      recording(10, '糸 (Live)'),
      recording(11, '時代'),
      recording(12, '空と君のあいだに'),
      recording(13, '時代 (Live)'),
    ]
    const options = searchOptions([song], tracks, { 10: 1, 11: 2, 13: 2 })
    expect(options.registered.map((o) => [o.songId, o.track])).toEqual([
      [1, song],
      [2, tracks[1]],
    ])
    expect(options.additions.map((o) => o.track)).toEqual([tracks[2]])
  })
})
