import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { memo, useEffect, useId, useRef, useState } from 'react'
import { levelLabel } from '../../shared/levels'
import { ApiError, api } from '../lib/api'
import { type Candidate, searchItunes } from '../lib/itunes'
import { type SearchOption, searchOptions } from '../lib/searchOptions'
import { prefetchRegisteredSpotify } from '../lib/spotify'
import { useDebounced } from '../lib/useDebounced'
import { actionErrorMessage, withVerification } from '../lib/verify'
import { Artwork } from './Artwork'
import { SearchIcon } from './Icons'

// iTunes は 1分あたり約20回まで。打鍵ごとに叩かないよう長めに待つ
const LOCAL_DEBOUNCE_MS = 200
const ITUNES_DEBOUNCE_MS = 600
const ITUNES_MIN_LENGTH = 2
// 制限に当たったら、しばらく外部検索を止めて制限が延びるのを防ぐ
const RATE_LIMIT_COOLDOWN_MS = 60_000

/** 入力補完つきの曲検索。登録済みの曲を先に、iTunes の候補をその下に出す。 */
export function SongSearch({
  initialValue,
  onValueChange,
}: {
  initialValue: string
  onValueChange: (value: string) => void
}) {
  const listId = useId()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [value, setValue] = useState(initialValue)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [composing, setComposing] = useState(false)
  // 添字だと非同期で候補が入れ替わったときに別の曲を指すため、候補の id で持つ
  const [activeId, setActiveId] = useState<string | null>(null)
  // 変換中と入力待ちの間に、直前の検索結果から別の曲を選んでしまわないようにする
  const term = composing ? '' : value.trim()
  const localTerm = useDebounced(term, LOCAL_DEBOUNCE_MS)
  const itunesTerm = useDebounced(term, ITUNES_DEBOUNCE_MS)
  const localReady = term.length > 0 && term === localTerm
  const itunesReady = term.length >= ITUNES_MIN_LENGTH && term === itunesTerm

  const local = useQuery({
    queryKey: ['suggest', localTerm],
    queryFn: ({ signal }) => api.suggest(localTerm, signal),
    enabled: localReady,
  })
  const itunes = useQuery({
    queryKey: ['itunes', itunesTerm],
    queryFn: ({ signal }) => searchItunes(itunesTerm, signal),
    enabled: itunesReady && cooldownUntil === 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const candidates = itunesReady ? (itunes.data ?? []) : []
  const rateLimited = itunes.error?.message === 'rate_limited'
  useEffect(() => {
    if (rateLimited) setCooldownUntil(Date.now() + RATE_LIMIT_COOLDOWN_MS)
  }, [rateLimited])
  useEffect(() => {
    if (cooldownUntil === 0) return
    const t = setTimeout(() => setCooldownUntil(0), Math.max(0, cooldownUntil - Date.now()))
    return () => clearTimeout(t)
  }, [cooldownUntil])
  const recordings = candidates.map(({ itunesTrackId, title, artist, titleVariants }) => ({
    itunesTrackId,
    title,
    artist,
    titleVariants,
  }))
  const resolved = useQuery({
    queryKey: ['resolve', recordings],
    queryFn: () => api.resolve(recordings),
    enabled: candidates.length > 0,
  })

  const register = useMutation({
    // 曲の登録も投票と同じく、初回は自動登録でないことを確認してから送る
    mutationFn: (c: Candidate) =>
      withVerification(() =>
        api.register({
          itunesTrackId: c.itunesTrackId,
          title: c.title,
          artist: c.artist,
          titleVariants: c.titleVariants,
          artworkUrl: c.artworkUrl,
          appleMusicUrl: c.appleMusicUrl,
          durationMs: c.durationMs,
        }),
      ),
    onSuccess: ({ id, created }, candidate) => {
      if (created) prefetchRegisteredSpotify(queryClient, id, candidate)
      // 追加した曲がランキングの新着や検索候補にすぐ出るようにする
      for (const key of ['ranking', 'suggest', 'resolve']) queryClient.invalidateQueries({ queryKey: [key] })
      navigate({ to: '/songs/$songId', params: { songId: String(id) } })
    },
  })

  const registerError = register.isError ? registerErrorMessage(register.error) : null

  const { registered, additions } = searchOptions(
    localReady ? (local.data ?? []) : [],
    candidates,
    resolved.isSuccess && !resolved.isFetching ? resolved.data : undefined,
  )
  const groups = [
    { key: 'songs', heading: '登録済みの曲', items: registered },
    { key: 'candidates', heading: '新しく追加できる曲', items: additions },
  ]
  const options = groups.flatMap((group) => group.items)

  const choose = (o: SearchOption) => {
    if (register.isPending) return // 追加中に別の候補を選んでも二重に登録しない
    if (o.songId === null) register.mutate(o.track)
    else navigate({ to: '/songs/$songId', params: { songId: String(o.songId) } })
  }

  const active = options.findIndex((o) => o.id === activeId)
  const moveActive = (delta: number) => {
    if (options.length === 0) return setActiveId(null)
    const next =
      active === -1 ? (delta > 0 ? 0 : options.length - 1) : (active + delta + options.length) % options.length
    setActiveId(options[next]?.id ?? null)
  }

  const changeValue = (next: string, commit: boolean) => {
    setValue(next)
    setActiveId(null)
    if (register.isError) register.reset()
    if (commit) onValueChange(next)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || composing || register.isPending) return // 日本語入力の変換確定 Enter では選ばない
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      moveActive(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      moveActive(-1)
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      const o = options[active]
      if (o) choose(o)
    } else if (e.key === 'Escape') {
      changeValue('', true)
    }
  }

  const activeOption = options[active]
  const searchingLocal = !localReady || local.isPending
  const searchingCatalog =
    !itunesReady || itunes.isPending || (candidates.length > 0 && (resolved.isPending || resolved.isFetching))
  const localFailed = localReady && local.isError
  const catalogFailed = itunesReady && itunes.isError && !rateLimited
  const resolveFailed = candidates.length > 0 && resolved.isError

  function statusMessage() {
    if (!term) return null
    if (localFailed) return '登録済みの曲を検索できませんでした。'
    if (catalogFailed || resolveFailed) return '追加できる曲を検索できませんでした。'
    if (searchingLocal) return '検索中…'
    if (term.length < ITUNES_MIN_LENGTH) return '「糸 中島みゆき」のように2文字以上入力すると、追加候補も探せます。'
    if (cooldownUntil || rateLimited) return '検索が混み合っています。約1分後に追加候補の検索を再開します。'
    if (searchingCatalog) return '追加できる曲を検索中…'
    if (!options.length) return '曲が見つかりません。曲名の一部やアーティスト名で試してください。'
    return null
  }

  return (
    <div>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-muted">
          <SearchIcon className="size-5" />
        </span>
        <input
          type="search"
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOption ? `${listId}-${activeOption.id}` : undefined}
          aria-label="曲名かアーティスト名"
          placeholder="曲名・アーティスト名"
          autoComplete="off"
          enterKeyHint="search"
          maxLength={100}
          readOnly={register.isPending}
          value={value}
          onChange={(e) => changeValue(e.target.value, !composing)}
          onCompositionStart={() => {
            setComposing(true)
            setActiveId(null)
          }}
          onCompositionEnd={(e) => {
            setComposing(false)
            changeValue(e.currentTarget.value, true)
          }}
          onKeyDown={onKeyDown}
          className="w-full rounded-xl border border-muted/70 bg-surface py-3 pr-4 pl-12 text-base placeholder:text-muted focus:border-focus focus:outline-2 focus:outline-offset-0 focus:outline-focus sm:text-lg"
        />
      </div>

      {registerError && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {registerError}
        </p>
      )}

      <div id={listId} role="listbox" aria-label="候補" aria-busy={register.isPending} className="mt-5">
        {groups.map(
          (group) =>
            group.items.length > 0 && (
              // biome-ignore lint/a11y/useSemanticElements: listbox 内の見出し付きグループは ARIA の group が正しい（fieldset はフォーム用）
              <div key={group.key} role="group" aria-labelledby={`${listId}-${group.key}`} className="mt-7 first:mt-0">
                <div id={`${listId}-${group.key}`} className="mb-1 text-sm font-bold">
                  {group.heading}
                </div>
                {group.items.map((o) => (
                  <SuggestionItem
                    key={o.id}
                    option={o}
                    domId={`${listId}-${o.id}`}
                    active={o.id === activeOption?.id}
                    pending={register.isPending ? register.variables : undefined}
                    onChoose={choose}
                  />
                ))}
              </div>
            ),
        )}
      </div>
      {/* 検索状態と候補件数を読み上げる。live region は常に置いておく */}
      <output aria-live="polite" className="mt-3 block text-sm text-muted">
        {statusMessage()}
        {term.length > 0 && <span className="sr-only">候補 {options.length} 件</span>}
      </output>
      {(localFailed || catalogFailed || resolveFailed) && (
        <button
          type="button"
          className="min-h-11 font-bold text-sm underline underline-offset-4"
          onClick={() => {
            if (localFailed) local.refetch()
            if (catalogFailed) itunes.refetch()
            if (resolveFailed) resolved.refetch()
          }}
        >
          もう一度検索
        </button>
      )}
    </div>
  )
}

const SuggestionItem = memo(function SuggestionItem({
  option,
  domId,
  active,
  pending,
  onChoose,
}: {
  option: SearchOption
  domId: string
  active: boolean
  pending: Candidate | undefined
  onChoose: (o: SearchOption) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  // 矢印キーで選んだ候補を画面内に入れる（スマホでキーボード表示中も見えるように）
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const { track } = option
  const note =
    'avgLevel' in track
      ? track.avgLevel === null
        ? '未評価'
        : `${levelLabel(track.avgLevel)} ${track.voteCount}票`
      : option.songId !== null
        ? '登録済み'
        : pending === track
          ? '追加中…'
          : '追加'

  return (
    <>
      {/* キーボード操作は入力欄（combobox）側で受ける */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: aria-activedescendant パターンのため */}
      <div
        ref={ref}
        id={domId}
        role="option"
        aria-selected={active}
        aria-disabled={!!pending}
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()} // 入力欄のフォーカスを保つ
        onClick={() => onChoose(option)}
        className={`grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-3 border-b border-line px-1 py-3 aria-disabled:cursor-wait ${
          active ? 'bg-tint outline-2 -outline-offset-2 outline-focus' : 'hover:bg-tint'
        }`}
      >
        <Artwork url={track.artworkUrl} />
        <span className="min-w-0">
          <span className="block font-bold wrap-anywhere">{track.title}</span>
          <span className="block text-sm text-muted wrap-anywhere">{track.artist}</span>
        </span>
        <span
          className={`shrink-0 ${
            option.songId === null
              ? 'rounded-full bg-pick px-4 py-1.5 text-sm font-bold text-pick-ink'
              : 'text-sm text-muted'
          }`}
        >
          {note}
        </span>
      </div>
    </>
  )
})

/** 曲の追加の失敗を画面の文言にする。確認ダイアログを閉じた場合は null（何も出さない）。 */
function registerErrorMessage(e: unknown): string | null {
  if (e instanceof ApiError && e.status === 422) {
    return 'カラオケ版やインストゥルメンタルは追加できません。歌入りの録音を選んでください。'
  }
  if (e instanceof ApiError && e.code === 'too_many_registrations') {
    return '今日はこれ以上曲を追加できません。明日またお試しください。'
  }
  return actionErrorMessage(e, '曲を追加できませんでした。もう一度選んでください。')
}
