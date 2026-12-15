const CROWN_COLORS = ['#f2b72e', '#bac4d0', '#d99160']

export function RankBadge({ rank }: { rank: number }) {
  const crownColor = CROWN_COLORS[rank - 1]
  return (
    <span className="relative grid min-w-8 shrink-0 place-items-center text-sm leading-none tabular-nums md:min-w-11 md:text-base/none">
      <span className="sr-only">順位</span>
      {crownColor ? (
        <>
          <svg aria-hidden viewBox="0 0 36 36" fill={crownColor} className="absolute size-8 md:size-10">
            <path d="M2.5 8 11 13 18 4l7 9 8.5-5-3 20a3 3 0 0 1-3 2.5h-19a3 3 0 0 1-3-2.5Z" />
            <circle cx="2.5" cy="8" r="2" />
            <circle cx="18" cy="4" r="2.3" />
            <circle cx="33.5" cy="8" r="2" />
          </svg>
          <span className="relative top-0.5 font-display text-board-edge md:top-[3px]">{rank}</span>
        </>
      ) : (
        <span className="relative -mx-[3px] grid h-6 min-w-8 place-items-center px-[9px] pb-[5px] md:h-8 md:min-w-10 md:px-3 md:pb-1.5">
          <LaurelBranch />
          <span className={rank < 10 ? 'font-display' : 'font-bold'}>{rank}</span>
          <LaurelBranch right />
        </span>
      )}
    </span>
  )
}

function LaurelBranch({ right = false }: { right?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 30"
      fill="currentColor"
      className={`absolute top-0 h-full text-muted/75 ${right ? 'right-0 -scale-x-100' : 'left-0'}`}
    >
      <path d="M3 7Q1 21 15 26" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.25" />
      <path d="M3 10Q1 4 6 1Q7 6 3 10M4 16Q-1 14 0 9Q4 11 4 16M4 16Q3 11 8 8Q8 14 4 16" />
      <path d="M7 21Q2 21 1 16Q6 17 7 21M7 21Q5 16 9 14Q10 18 7 21M13 25Q7 27 5 22Q10 21 13 25M13 25Q9 22 12 18Q15 22 13 25" />
    </svg>
  )
}
