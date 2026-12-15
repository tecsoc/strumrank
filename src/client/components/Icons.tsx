export function SearchIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className={className}>
      <circle cx="10.5" cy="10.5" r="7.25" />
      <path d="m16 16 5 5" strokeLinecap="round" />
    </svg>
  )
}

export function Chevron({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}>
      <path d="m9 5 7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function NoteIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
      <path d="M9 17V5l12-2v12M9 9l12-2" strokeLinejoin="round" />
      <ellipse cx="6" cy="17.5" rx="3" ry="2.5" />
      <ellipse cx="18" cy="15.5" rx="3" ry="2.5" />
    </svg>
  )
}
