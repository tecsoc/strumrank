import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import type { SongDetail, SongResponse } from '../../shared/api'
import { LEVELS, levelLabel, MAX_LEVEL } from '../../shared/levels'
import { googleScoreSearchUrl, ufretSearchUrl } from '../../shared/links'
import { Artwork } from '../components/Artwork'
import { Fingerboard, LevelName } from '../components/FretMeter'
import { PickIcon } from '../components/PickIcon'
import { SpotifyLink } from '../components/SpotifyLink'
import { ApiError, api } from '../lib/api'
import { usePageTitle } from '../lib/usePageTitle'
import { actionErrorMessage, withVerification } from '../lib/verify'

export const Route = createFileRoute('/songs/$songId')({
  component: SongPage,
})

function SongPage() {
  const id = Number(Route.useParams().songId)
  const valid = Number.isInteger(id) && id > 0
  const navigate = useNavigate()
  const query = useQuery({ queryKey: ['song', id], queryFn: () => api.song(id), enabled: valid })
  const song = query.data && 'song' in query.data ? query.data.song : null
  const notFound = !valid || (query.error instanceof ApiError && query.error.status === 404)
  usePageTitle(song ? `${song.title} / ${song.artist}` : notFound ? '曲が見つかりません' : '曲の詳細')

  // 重複として統合済みの曲は統合先へ移す
  const mergedInto = query.data && 'mergedInto' in query.data ? query.data.mergedInto : null
  useEffect(() => {
    if (mergedInto !== null) navigate({ to: '/songs/$songId', params: { songId: String(mergedInto) }, replace: true })
  }, [mergedInto, navigate])

  if (!valid || (query.isError && !query.data)) {
    return (
      <p role="alert" className="py-16 text-muted">
        {notFound ? 'この曲は見つかりません。' : '曲の情報を読み込めませんでした。'}
        {notFound ? (
          <Link to="/add" className="underline">
            別の曲を探す
          </Link>
        ) : (
          <button type="button" className="min-h-11 underline" onClick={() => query.refetch()}>
            再読み込み
          </button>
        )}
      </p>
    )
  }
  if (!song) return <output className="py-16 text-muted">読み込み中…</output>
  return <SongView key={id} song={song} />
}

function SongView({ song }: { song: SongDetail }) {
  const max = Math.max(1, ...song.distribution)
  return (
    <main className="grid gap-y-7 pt-2 sm:pt-4 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-10">
      <div className="flex items-center gap-4 sm:gap-6">
        <span className="w-[29%] max-w-36 shrink-0 sm:w-36">
          <Artwork url={song.artworkUrl} size={144} />
        </span>
        <div className="min-w-0">
          <h1 className="page-title text-[1.375rem] leading-tight wrap-anywhere sm:text-[1.75rem]">{song.title}</h1>
          <p className="mt-1 text-muted wrap-anywhere">{song.artist}</p>
          <LikeButton song={song} />
        </div>
      </div>

      <div className="lg:row-span-2 lg:border-l lg:border-line lg:pl-12">
        <section aria-labelledby="summary" className="border-b border-line pb-5 sm:pb-7">
          <h2 id="summary" className="text-lg font-bold">
            みんなの難易度評価
          </h2>
          {song.avgLevel === null ? (
            <p className="mt-1 text-sm text-muted">まだ投票がありません。</p>
          ) : (
            <>
              <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-lg font-bold">{levelLabel(song.avgLevel)}</span>
                <span className="text-sm text-muted tabular-nums">
                  平均 {song.avgLevel.toFixed(1)} / {MAX_LEVEL}（{song.voteCount}票）
                </span>
              </p>
              <dl className="mt-3 grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 text-sm">
                {LEVELS.map((l, i) => (
                  <Distribution key={l.value} label={l.label} count={song.distribution[i] ?? 0} max={max} />
                ))}
              </dl>
            </>
          )}
        </section>
        <VoteBoard song={song} />
      </div>

      <section aria-labelledby="links">
        <h2 id="links" className="text-lg font-bold">
          曲を聴く
        </h2>
        <div className="mt-2 flex flex-wrap items-center gap-2 sm:gap-3 dark:*:h-[46px] dark:*:w-[151px] dark:*:rounded-[10px] dark:sm:*:h-12 dark:sm:*:w-[158px]">
          {/* Apple Music Identity Guidelines: 公式バッジを改変せず、Apple Music へリンクし、他サービスより先に置く */}
          {song.appleMusicUrl && (
            <a
              href={song.appleMusicUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center p-1 dark:bg-muted dark:p-0.5"
            >
              <img
                src="/badges/apple-music-ja.svg"
                alt="Apple Music で聴く"
                width={140}
                height={40}
                className="h-10 w-auto dark:h-full"
              />
            </a>
          )}
          <SpotifyLink key={song.id} song={song} />
        </div>

        <h2 className="mt-6 text-lg font-bold">コード譜・楽譜を探す</h2>
        <ul className="mt-2 divide-y divide-line border-y border-line">
          <ExternalLink href={ufretSearchUrl(song.title)}>U-FRET でコード譜を探す</ExternalLink>
          <ExternalLink href={googleScoreSearchUrl(song.title, song.artist)}>Google で楽譜を探す</ExternalLink>
        </ul>
      </section>
    </main>
  )
}

function Distribution({ label, count, max }: { label: string; count: number; max: number }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd aria-hidden className="h-2 rounded-full bg-line">
        <span className="block h-full rounded-full bg-pick" style={{ width: `${(count / max) * 100}%` }} />
      </dd>
      <dd className="text-right tabular-nums">{count}票</dd>
    </>
  )
}

function useSongUpdate(songId: number) {
  const queryClient = useQueryClient()
  return (data: SongResponse) => {
    queryClient.setQueryData(['song', songId], data)
    for (const key of ['ranking', 'suggest']) queryClient.invalidateQueries({ queryKey: [key] })
  }
}

/** いいねは誰でも押せる。難易度の投票とは独立していて、ランキングの順位はいいね数で決まる。 */
function LikeButton({ song }: { song: SongDetail }) {
  const onSuccess = useSongUpdate(song.id)
  const mutation = useMutation({
    // 初回は確認ダイアログを挟んでから送る（署名付きの投票者 ID が必要）
    mutationFn: (like: boolean) => withVerification(() => (like ? api.like(song.id) : api.unlike(song.id))),
    onSuccess,
  })
  const liked = mutation.isPending ? mutation.variables : song.myLike
  const count = song.likeCount + (mutation.isPending ? (liked ? 1 : -1) : 0)
  const likeError = mutation.isError
    ? actionErrorMessage(mutation.error, 'いいねを保存できませんでした。もう一度押してください。')
    : null

  return (
    <div className="mt-3">
      <button
        type="button"
        aria-pressed={liked}
        aria-disabled={mutation.isPending}
        onClick={() => !mutation.isPending && mutation.mutate(!song.myLike)}
        className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2 text-sm font-bold transition-transform active:scale-95 ${
          liked ? 'border-pick bg-pick text-pick-ink' : 'border-ink hover:bg-tint'
        }`}
      >
        <PickIcon filled={liked} className={`size-5 ${liked ? 'text-pick-ink' : 'text-ink'}`} />
        いいね
        <span className="tabular-nums">{Math.max(0, count)}</span>
      </button>
      {likeError && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {likeError}
        </p>
      )}
    </div>
  )
}

/** 難易度は弾き語りしたことがある人向けの任意の投票。指板の上で近いところを選ぶ。 */
function VoteBoard({ song }: { song: SongDetail }) {
  const onSuccess = useSongUpdate(song.id)
  const mutation = useMutation({
    mutationFn: (level: number) => withVerification(() => api.vote(song.id, level)),
    onSuccess,
  })
  const selected = mutation.isPending ? mutation.variables : song.myVote
  const voteError = mutation.isError
    ? actionErrorMessage(mutation.error, '評価を保存できませんでした。もう一度選んでください。')
    : null

  return (
    <section aria-labelledby="vote" className="mt-5 sm:mt-7">
      <h2 id="vote" className="text-lg font-bold">
        {song.myVote === null ? '難易度に投票' : 'あなたの評価'}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {song.myVote === null ? '弾き語りしたときの難しさを選んでください。' : '選び直すと評価を変更できます。'}
      </p>
      <div className="relative mt-4 grid grid-cols-4">
        <div
          aria-hidden
          className="vote-board absolute inset-x-0 top-0 h-16 overflow-hidden rounded-lg inset-ring inset-ring-ink/15"
        >
          <Fingerboard />
        </div>
        {LEVELS.map((l) => (
          <button
            key={l.value}
            type="button"
            aria-pressed={selected === l.value}
            aria-disabled={mutation.isPending}
            onClick={() => !mutation.isPending && mutation.mutate(l.value)}
            className="group relative flex flex-col items-center gap-2 text-sm font-medium text-ink hover:text-pick focus-visible:ring-2 focus-visible:ring-paper aria-pressed:font-bold aria-pressed:text-pick"
          >
            <span className="flex h-16 w-full items-center justify-center">
              <span className="grid size-7 place-items-center rounded-full border-2 border-ink bg-paper text-pick-ink transition-transform group-hover:scale-110 group-hover:border-pick group-aria-pressed:scale-110 group-aria-pressed:border-pick group-aria-pressed:bg-pick dark:border-paper dark:bg-ink dark:ring-2 dark:ring-paper">
                <svg aria-hidden viewBox="0 0 20 20" fill="none" className="hidden size-4 group-aria-pressed:block">
                  <path
                    d="m3 10 5 5 9-10"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            </span>
            <LevelName level={l.value} />
          </button>
        ))}
      </div>
      {voteError && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {voteError}
        </p>
      )}
      <output aria-live="polite" className="mt-2 block text-sm">
        {mutation.isPending ? '保存中…' : mutation.isSuccess ? '評価を保存しました。' : null}
      </output>
    </section>
  )
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <li>
      <a href={href} target="_blank" rel="noopener noreferrer" className="flex justify-between py-3 hover:text-muted">
        {children}
        <span aria-hidden className="text-muted">
          ↗
        </span>
      </a>
    </li>
  )
}
