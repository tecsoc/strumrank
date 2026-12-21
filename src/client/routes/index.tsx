import { useInfiniteQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { memo } from 'react'
import { z } from 'zod'
import type { SongSummary } from '../../shared/api'
import { LEVELS, levelLabel, MAX_LEVEL, MIN_LEVEL, SORTS, type Sort } from '../../shared/levels'
import { Artwork } from '../components/Artwork'
import { FretMeter, LevelName } from '../components/FretMeter'
import { Chevron, NoteIcon } from '../components/Icons'
import { PickIcon } from '../components/PickIcon'
import { RankBadge } from '../components/RankBadge'
import { api } from '../lib/api'

// 絞り込み条件は URL クエリだけを正とする（共有・戻る操作で同じ一覧になる）
const searchSchema = z.object({
  level: z.number().int().min(MIN_LEVEL).max(MAX_LEVEL).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
})

export const Route = createFileRoute('/')({
  validateSearch: searchSchema,
  component: RankingPage,
})

const DEFAULT_SORT: Sort = 'likes'
const SORT_LABELS: Record<Sort, string> = {
  likes: 'いいね順',
  easy: 'やさしい順',
  hard: '難しい順',
  votes: '投票数順',
  new: '新着順',
}

const sortParam = (s: Sort) => (s === DEFAULT_SORT ? undefined : s)

function useRanking(level: number | undefined, sort: Sort) {
  return useInfiniteQuery({
    queryKey: ['ranking', level ?? null, sort],
    queryFn: ({ pageParam }) => api.ranking({ level, sort, cursor: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

function RankingPage() {
  const { level, sort = DEFAULT_SORT } = Route.useSearch()
  const query = useRanking(level, sort)
  // ページ送りの間に順位が入れ替わると同じ曲が2ページに出うるため、id で重複を除く
  const items = [...new Map((query.data?.pages.flatMap((p) => p.items) ?? []).map((s) => [s.id, s] as const)).values()]

  return (
    <main>
      <div className="relative flex min-h-28 flex-col justify-center overflow-hidden border-b border-ink py-4 sm:min-h-40 dark:border-line">
        <div aria-hidden className="pointer-events-none absolute right-0 bottom-0 w-[44%] max-w-[310px]">
          <span className="record" />
          <img src="/guitar.svg" alt="" className="relative w-full" />
        </div>
        <h1 className="page-title relative text-[clamp(1.25rem,5.9vw,1.75rem)] leading-tight tracking-tight sm:text-[clamp(1.75rem,4.5vw,2.25rem)]">
          弾き語りランキング
        </h1>
        <p className="relative mt-2 text-sm text-muted sm:mt-3 sm:text-base">
          みんなの評価から、
          <br className="md:hidden" />
          自分に合う曲を探そう。
        </p>
      </div>

      <Filters level={level} sort={sort} />

      <section aria-label="ランキング" aria-busy={query.isPending}>
        {query.isPending ? (
          <Loading />
        ) : query.isError && !query.data ? (
          <LoadError retry={() => query.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState level={level} sort={sort} />
        ) : (
          <ol>
            {items.map((song, i) => (
              <RankingRow key={song.id} song={song} rank={sort === 'new' ? null : i + 1} />
            ))}
          </ol>
        )}

        {query.isFetchNextPageError && (
          <p role="alert" className="mt-6 text-sm text-danger">
            続きを読み込めませんでした。
            <button type="button" className="underline" onClick={() => query.fetchNextPage()}>
              もう一度読み込む
            </button>
          </p>
        )}

        {query.hasNextPage && !query.isFetchNextPageError && (
          <button
            type="button"
            className="mt-6 w-full rounded-full border border-line py-2.5 text-sm font-bold hover:bg-tint"
            disabled={query.isFetchingNextPage}
            onClick={() => query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? '読み込み中…' : 'さらに表示'}
          </button>
        )}
      </section>
    </main>
  )
}

function Filters({ level, sort }: { level: number | undefined; sort: Sort }) {
  const navigate = Route.useNavigate()
  const options = [{ value: undefined, label: 'すべて' }, ...LEVELS]
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between border-b border-line">
      <span className="text-sm font-bold md:hidden">難易度で絞り込む</span>
      <nav aria-label="難易度" className="order-last grid w-full grid-cols-5 md:order-first md:flex md:w-auto md:gap-2">
        {options.map(({ value, label }) => (
          <Link
            key={value ?? 'all'}
            to="/"
            search={{ level: value, sort: sortParam(sort) }}
            replace
            resetScroll={false}
            activeOptions={{ exact: true }}
            aria-current={level === value ? 'true' : undefined}
            className={`-mb-px flex min-h-12 items-center justify-center border-b-[3px] text-sm md:min-h-14 md:px-3 md:text-base lg:px-5 ${
              level === value
                ? 'border-pick font-bold text-pick'
                : 'border-transparent text-muted hover:border-line hover:text-ink'
            }`}
          >
            {value === undefined ? label : <LevelName level={value} />}
          </Link>
        ))}
      </nav>
      <label className="relative inline-flex min-h-11 items-center gap-2 text-sm font-bold">
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          className="pointer-events-none absolute left-2 size-4"
        >
          <path d="M2 5h16M2 10h11M2 15h6" />
        </svg>
        <select
          aria-label="並び順"
          value={sort}
          onChange={(e) =>
            navigate({ search: { level, sort: sortParam(e.target.value as Sort) }, replace: true, resetScroll: false })
          }
          className="min-h-11 appearance-none rounded-lg bg-transparent pr-6 pl-8 hover:bg-surface"
        >
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {SORT_LABELS[s]}
            </option>
          ))}
        </select>
        <Chevron className="pointer-events-none absolute right-1 size-4 rotate-90" />
      </label>
    </div>
  )
}

const RankingRow = memo(function RankingRow({ song, rank }: { song: SongSummary; rank: number | null }) {
  return (
    <li className="border-b border-line">
      <Link
        to="/songs/$songId"
        params={{ songId: String(song.id) }}
        className="group flex items-center gap-2 py-3 transition-colors hover:bg-tint max-[360px]:gap-1.5 md:gap-4 md:px-3 md:py-4"
      >
        {rank !== null && <RankBadge rank={rank} />}
        <span className="w-11 shrink-0 max-[360px]:w-9 md:w-16">
          <Artwork url={song.artworkUrl} size={64} />
        </span>

        <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 md:gap-x-5">
          <span className="col-span-2 line-clamp-2 leading-snug font-bold wrap-anywhere md:col-span-1 md:text-lg">
            {song.title}
          </span>
          <span className="mt-0.5 truncate text-sm text-muted max-[360px]:col-span-2 md:row-start-2">
            {song.artist}
          </span>
          {song.likeCount > 0 && (
            <span className="flex items-center gap-0.5 text-sm font-bold tabular-nums md:row-span-2 md:row-start-1 md:w-16 md:gap-1.5 md:text-base">
              <PickIcon filled className="size-3.5 text-muted md:size-5" />
              <span className="sr-only">いいね</span>
              {song.likeCount}
            </span>
          )}
        </span>
        {song.avgLevel === null ? (
          <span className="shrink-0 text-right text-sm text-muted md:w-56">難易度は未評価</span>
        ) : (
          <span className="flex shrink-0 flex-col items-end gap-1.5 md:w-56 md:flex-row md:items-center md:justify-end md:gap-5">
            <FretMeter avg={song.avgLevel} />
            <span className="flex w-24 flex-wrap items-center justify-between text-sm max-[360px]:w-20 sm:flex-col sm:items-start">
              <span className="font-bold">
                <LevelName level={song.avgLevel} />
              </span>
              <span className="text-muted tabular-nums">{song.voteCount}票</span>
            </span>
          </span>
        )}
        <Chevron className="size-[18px] shrink-0 text-muted transition-transform group-hover:translate-x-0.5 max-md:hidden" />
      </Link>
    </li>
  )
})

function Loading() {
  return <output className="block py-12 text-center text-muted">読み込み中…</output>
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <p role="alert" className="py-12 text-center text-danger">
      曲を読み込めませんでした。
      <button type="button" className="min-h-11 underline" onClick={retry}>
        再読み込み
      </button>
    </p>
  )
}

function EmptyState({ level, sort }: { level: number | undefined; sort: Sort }) {
  if (level !== undefined) {
    return (
      <div className="py-12 text-center">
        <p className="font-bold">{levelLabel(level)}の曲はまだありません</p>
        <Link to="/" search={{ sort: sortParam(sort) }} replace className="primary-action mt-5">
          すべての難易度を見る
        </Link>
      </div>
    )
  }
  if (sort === 'new') return <NoSongs />
  return <RecentSongs sort={sort} />
}

// 投票前の曲も、ランキングが空のときは新着から直接開けるようにする。
function RecentSongs({ sort }: { sort: Sort }) {
  const recent = useRanking(undefined, 'new')
  const songs = recent.data?.pages[0]?.items
  if (recent.isPending) return <Loading />
  if (!songs) return <LoadError retry={() => recent.refetch()} />
  if (songs.length === 0) return <NoSongs />
  return (
    <section aria-labelledby="recent" className="mt-6">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 id="recent" className="text-lg font-bold">
          新着の曲
        </h2>
        <p className="text-sm text-muted">
          {sort === 'likes'
            ? 'いいねや難易度の投票で、曲がランキングに入ります。'
            : '難易度の投票がある曲はまだありません。'}
        </p>
      </div>
      <ul>
        {songs.slice(0, 3).map((song) => (
          <RankingRow key={song.id} song={song} rank={null} />
        ))}
      </ul>
      {songs.length > 3 && (
        <Link to="/" search={{ sort: 'new' }} className="mt-3 inline-flex min-h-11 items-center gap-1 font-bold">
          新着をすべて見る
          <Chevron className="size-4" />
        </Link>
      )}
    </section>
  )
}

function NoSongs() {
  return (
    <div className="py-12 text-center">
      <NoteIcon className="mx-auto mb-4 size-9 text-muted" />
      <p className="font-bold">まだ曲が登録されていません</p>
      <Link to="/add" className="primary-action mt-5">
        最初の曲を追加
      </Link>
    </div>
  )
}
