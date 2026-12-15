// フロントと API で共有するリクエスト/レスポンスの型

/** 曲名・アーティスト名それぞれの文字数上限 */
export const MAX_SONG_NAME_LENGTH = 200

export type SongSummary = {
  id: number
  title: string
  artist: string
  artworkUrl: string | null
  voteCount: number
  avgLevel: number | null
  likeCount: number
}

export type RankingResponse = {
  items: SongSummary[]
  nextCursor: number | null
}

export type SongDetail = SongSummary & {
  appleMusicUrl: string | null
  /** 確認済みの Spotify 曲ページ。未確定ならクリック時に照合し、候補がなければ検索する */
  spotifyUrl: string | null
  /** distribution[i] は難易度 i+1 の票数 */
  distribution: number[]
  myVote: number | null
  myLike: boolean
}

/** 統合済みの曲を開いたときは統合先の ID を返す */
export type SongResponse = { song: SongDetail } | { mergedInto: number }

export type RegisterSongInput = {
  itunesTrackId: number
  title: string
  artist: string
  titleVariants?: { title: string; artist: string }[]
  artworkUrl?: string
  appleMusicUrl?: string
  durationMs?: number
}

export type ResolveResponse = Record<string, number>
