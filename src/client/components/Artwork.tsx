import { useState } from 'react'
import { NoteIcon } from './Icons'

export function Artwork({ url, size = 48 }: { url: string | null | undefined; size?: number }) {
  const [failed, setFailed] = useState<string>()
  return (
    <span
      style={{ width: size }}
      className="grid aspect-square max-w-full shrink-0 place-items-center overflow-hidden rounded-lg bg-line text-muted"
    >
      {url && url !== failed ? (
        <img
          src={url}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          className="size-full object-cover"
          onError={() => setFailed(url)}
        />
      ) : (
        <NoteIcon className="size-1/2" />
      )}
    </span>
  )
}
