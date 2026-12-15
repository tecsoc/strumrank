import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { loadTurnstile, TURNSTILE_ACTION } from '../lib/turnstile'

/**
 * 投票・いいねの前に1回だけ出す確認ダイアログ。Turnstile のトークンを受け取ったら onToken を呼ぶ。
 * 確認が済むと署名付きの投票者 ID が発行され、以後は出ない。
 */
export function VerifyGate({
  siteKey,
  onToken,
  onCancel,
  error,
}: {
  siteKey: string
  onToken: (token: string) => void
  onCancel: () => void
  error: string | null
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const widgetRef = useRef<HTMLDivElement>(null)
  const [loadError, setLoadError] = useState(false)

  // ウィジェットの描画。onToken は最新を参照する
  const onTokenRef = useRef(onToken)
  onTokenRef.current = onToken
  useEffect(() => {
    let widgetId: string | null = null
    let cancelled = false
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !widgetRef.current) return
        widgetId = ts.render(widgetRef.current, {
          sitekey: siteKey,
          action: TURNSTILE_ACTION,
          language: 'ja',
          theme: 'auto',
          callback: (token) => onTokenRef.current(token),
          'error-callback': () => setLoadError(true),
        })
      })
      .catch(() => setLoadError(true))
    return () => {
      cancelled = true
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId)
    }
  }, [siteKey])

  // DOM から外す前に閉じると、ブラウザが操作元にフォーカスを戻せる。
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={onCancel}
      className="m-auto w-[calc(100%-2rem)] max-w-sm min-w-[min(100%,304px)] rounded-2xl bg-surface p-5 text-ink shadow-lg backdrop:bg-black/40"
    >
      <h1 id={titleId} className="text-lg font-bold">
        ロボットでないことを確認します
      </h1>
      <p className="mt-1 text-sm text-muted">自動操作を防ぐための確認です。通常は初回だけ表示されます。</p>
      <div ref={widgetRef} className={`grid justify-center ${loadError ? '' : 'mt-4 min-h-[65px]'}`} />
      {(error || loadError) && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error ?? '確認を読み込めませんでした。通信状況を確認して、もう一度お試しください。'}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-11 rounded-full px-4 text-sm font-bold text-muted hover:bg-tint hover:text-ink"
        >
          やめる
        </button>
      </div>
    </dialog>
  )
}
