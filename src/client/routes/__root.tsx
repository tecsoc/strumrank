import type { QueryClient } from '@tanstack/react-query'
import { createRootRouteWithContext, Link, Outlet, useCanGoBack, useLocation, useRouter } from '@tanstack/react-router'
import { Chevron, SearchIcon } from '../components/Icons'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootLayout,
  notFoundComponent: () => (
    <p className="py-16 text-muted">
      ページが見つかりません。
      <Link to="/" className="underline">
        ランキングに戻る
      </Link>
    </p>
  ),
})

function RootLayout() {
  const path = useLocation({ select: (location) => location.pathname })
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1024px] flex-col px-4 sm:px-8">
      <header className="flex items-center justify-between gap-2 py-4 sm:py-6">
        <Link
          to="/"
          search={{}}
          className="flex items-center gap-2 font-display text-xl tracking-tight text-pick max-[360px]:text-base sm:text-[1.75rem]"
        >
          <img src="/favicon.svg" alt="" width={36} height={36} className="size-7 max-[360px]:size-6 sm:size-9" />
          strumrank
        </Link>
        {path === '/add' ? (
          <BackLink />
        ) : (
          <Link to="/add" className="primary-action max-sm:gap-1.5 max-sm:px-3">
            <SearchIcon className="size-4 sm:size-[18px]" />
            曲を検索・追加
          </Link>
        )}
      </header>
      {path.startsWith('/songs/') && <BackLink />}
      <Outlet />
      <div className="grow" />
      <footer className="mt-14 border-t border-line pt-5 pb-8 text-sm leading-relaxed text-muted">
        <p>strumrank は個人が運営する非公式サイトです。各音楽サービスとは提携していません。</p>
        <p className="mt-1">
          曲の追加時と「Spotify で探す」を押したときに、Apple と ReccoBeats に曲情報を照会することがあります。
        </p>
        <p className="mt-1">
          Apple Music は Apple Inc.、Spotify は Spotify AB の商標です。曲の作品情報の一部に{' '}
          <a href="https://musicbrainz.org/" target="_blank" rel="noopener noreferrer" className="underline">
            MusicBrainz
          </a>{' '}
          のデータを利用しています。
        </p>
      </footer>
    </div>
  )
}

function BackLink() {
  const router = useRouter()
  const canGoBack = useCanGoBack()
  const className = 'inline-flex min-h-11 items-center gap-1 self-start text-sm font-bold text-muted hover:text-ink'
  const icon = <Chevron className="size-4 rotate-180" />
  return canGoBack ? (
    <button type="button" onClick={() => router.history.back()} className={className}>
      {icon} 戻る
    </button>
  ) : (
    <Link to="/" className={className}>
      {icon} ランキングへ
    </Link>
  )
}
