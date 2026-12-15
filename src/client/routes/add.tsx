import { createFileRoute, useLocation } from '@tanstack/react-router'
import { SongSearch } from '../components/SongSearch'
import { usePageTitle } from '../lib/usePageTitle'

export const Route = createFileRoute('/add')({
  component: AddPage,
})

function AddPage() {
  usePageTitle('曲を検索・追加')
  const { queryClient } = Route.useRouteContext()
  // 戻る操作のため、検索語は履歴ごとにメモリ内だけで保持する。
  const entry = useLocation({ select: (location) => location.state.__TSR_key })
  const key = ['searchInput', entry]
  return (
    <main className="mx-auto w-full max-w-[640px] pt-6 sm:pt-12">
      <h1 className="font-display text-2xl leading-tight sm:text-3xl">曲を検索・追加</h1>
      <p className="mt-3 mb-5 text-sm text-muted sm:text-base">曲名かアーティスト名で探せます。</p>
      <SongSearch
        key={entry}
        initialValue={queryClient.getQueryData<string>(key) ?? ''}
        onValueChange={(value) => queryClient.setQueryData(key, value)}
      />
      <p className="mt-4 text-sm text-muted">シングル・アルバム・ライブ版は1曲にまとめます。</p>
    </main>
  )
}
