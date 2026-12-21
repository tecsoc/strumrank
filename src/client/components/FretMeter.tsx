import { memo } from 'react'
import { LEVELS, levelLabel, MAX_LEVEL } from '../../shared/levels'

/** 狭い画面でも4段階すべてを並べられるよう「向け」を省略する。 */
export function LevelName({ level }: { level: number }) {
  const label = levelLabel(level)
  return (
    <span>
      <span className="sm:hidden">{label.replace(/向け$/, '')}</span>
      <span className="max-sm:hidden">{label}</span>
    </span>
  )
}

/**
 * 難易度を指板の上の押さえる位置で表す。ナット（左端）が初心者向け、右へ行くほど難しい。
 * 平均値は小数のまま位置に反映するので、同じレベル内の差も見える。
 */
export const FretMeter = memo(function FretMeter({ avg }: { avg: number }) {
  const position = ((avg - 0.5) / MAX_LEVEL) * 100
  return (
    <span
      role="img"
      aria-label={`難易度の平均 ${avg.toFixed(1)}`}
      className="fret-meter relative block h-5 w-24 shrink-0 overflow-hidden rounded-[3px] bg-board shadow-[inset_0_2px_0_var(--color-board-edge),inset_0_-2px_0_var(--color-board-edge)] max-[360px]:w-20 dark:shadow-none"
    >
      <Fingerboard />
      <span
        className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-pick ring-2 ring-paper"
        style={{ left: `${position}%` }}
      />
    </span>
  )
})

// 上ほど細い弦（実際のギターの1弦側を上に見立てる）
const STRINGS = [
  { top: '25%', h: 'h-px' },
  { top: '50%', h: 'h-[1.5px]' },
  { top: '75%', h: 'h-[2px]' },
]

/** ナット・フレット・弦の描画。投票用の指板と共用する。 */
export function Fingerboard() {
  return (
    <>
      <span aria-hidden className="absolute inset-y-0 left-0 w-[5px] bg-nut" />
      {LEVELS.slice(1).map((l) => (
        <span
          key={l.value}
          aria-hidden
          className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-fret"
          style={{ left: `${((l.value - 1) / MAX_LEVEL) * 100}%` }}
        />
      ))}
      {STRINGS.map((s) => (
        <span
          key={s.top}
          aria-hidden
          className={`absolute inset-x-0 -translate-y-1/2 bg-string/80 ${s.h}`}
          style={{ top: s.top }}
        />
      ))}
    </>
  )
}
