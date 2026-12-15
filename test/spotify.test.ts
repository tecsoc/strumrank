import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createDb } from '../src/worker/db/client'
import { songs } from '../src/worker/db/schema'
import { type Deps, enrichSong, mergeSong, spotifyTrackUrl } from '../src/worker/musicbrainz'
import { registerSong } from '../src/worker/songs'

const db = createDb(env.DB)
let seq = 0
const uniqueArtist = () => `spotify-artist-${++seq}-${Math.random().toString(36).slice(2, 8)}`
const register = async (title: string, artist: string) =>
  (await registerSong(db, { itunesTrackId: Math.floor(Math.random() * 1e9) + 1, title, artist })).id
const getRow = (id: number) => db.select().from(songs).where(eq(songs.id, id)).get()

const TRACK = '6MCjmGYlw6mQVWRFVgBRvB'

/** recording の lookup で、指定した relations を返す MusicBrainz のモック。lookup の URL も記録する */
function mb(relationsByRecording: Record<string, unknown[]>, lookups: string[] = []): Deps {
  return {
    sleep: async () => {},
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/recording?')) {
        return Response.json({ recordings: Object.keys(relationsByRecording).map((id) => ({ id, score: 100 })) })
      }
      lookups.push(url)
      const id = url.split('/recording/')[1]?.split('?')[0] ?? ''
      return Response.json({ relations: relationsByRecording[id] ?? [] })
    }) as typeof fetch,
  }
}

describe('spotifyTrackUrl: url-rels から Spotify の曲ページを取り出す', () => {
  it.each([
    [`https://open.spotify.com/track/${TRACK}`, `https://open.spotify.com/track/${TRACK}`],
    [`https://open.spotify.com/track/${TRACK}?si=abc`, `https://open.spotify.com/track/${TRACK}`],
    [`https://open.spotify.com/intl-ja/track/${TRACK}`, `https://open.spotify.com/track/${TRACK}`],
  ])('%s → %s', (resource, expected) => {
    expect(spotifyTrackUrl([{ url: { resource } }])).toBe(expected)
  })

  it.each([
    ['アルバムのページ', `https://open.spotify.com/album/${TRACK}`],
    ['ID の長さが違う', 'https://open.spotify.com/track/abc'],
    ['別のドメイン', `https://open.spotify.com.evil.example/track/${TRACK}`],
    ['javascript スキーム', `javascript:alert(1)//open.spotify.com/track/${TRACK}`],
  ])('%s は捨てる', (_label, resource) => {
    expect(spotifyTrackUrl([{ url: { resource } }])).toBeNull()
  })
})

describe('名寄せのついでに Spotify の曲ページを保存する', () => {
  it('保存済みの直リンクがあれば上書きせず、外部照合も追加しない', async () => {
    const id = await register('すでにある曲', uniqueArtist())
    const own = 'https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAAA'
    await db
      .update(songs)
      .set({ spotifyUrl: own, appleMusicUrl: 'https://music.apple.com/jp/song/test/123' })
      .where(eq(songs.id, id))
    const lookups: string[] = []
    await enrichSong(db, id, mb({ a: [] }, lookups))
    expect(lookups).toHaveLength(1)
    expect((await getRow(id))?.spotifyUrl).toBe(own)
  })

  it('Apple 曲 ID がある場合は MusicBrainz だけを照会し、作品一致のリンクを保存しない', async () => {
    const id = await register('照合の制限', uniqueArtist())
    await db
      .update(songs)
      .set({ appleMusicUrl: 'https://music.apple.com/jp/album/test/900?i=123' })
      .where(eq(songs.id, id))
    const deps = mb({
      rec: [{ work: { id: 'work-429' } }, { url: { resource: `https://open.spotify.com/track/${TRACK}` } }],
    })
    const calls: string[] = []
    const lookup: Deps = {
      ...deps,
      fetch: async (request, init) => {
        const url = new URL(String(request))
        calls.push(url.hostname)
        if (url.hostname !== 'musicbrainz.org') throw new Error('unexpected external request')
        return deps.fetch(request, init)
      },
    }
    await enrichSong(db, id, lookup)
    await enrichSong(db, id, lookup)
    expect(calls).toEqual(['musicbrainz.org', 'musicbrainz.org'])
    expect(await getRow(id)).toMatchObject({ mbStatus: 'done', mbWorkId: 'work-429', mbAttempts: 0, spotifyUrl: null })
  })

  it('work と同じ recording に付いていれば保存し、lookup に url-rels を含める', async () => {
    const id = await register('夜に駆ける', uniqueArtist())
    const lookups: string[] = []
    await enrichSong(
      db,
      id,
      mb(
        { rec1: [{ work: { id: 'w-yoru' } }, { url: { resource: `https://open.spotify.com/track/${TRACK}` } }] },
        lookups,
      ),
    )
    expect((await getRow(id))?.spotifyUrl).toBe(`https://open.spotify.com/track/${TRACK}`)
    expect(lookups[0]).toContain('inc=work-rels+url-rels')
  })

  it('別の recording の Spotify を work と組み合わせない', async () => {
    const id = await register('ドライフラワー', uniqueArtist())
    const lookups: string[] = []
    await enrichSong(
      db,
      id,
      mb(
        { a: [{ url: { resource: `https://open.spotify.com/track/${TRACK}` } }], b: [{ work: { id: 'w-dry' } }] },
        lookups,
      ),
    )
    expect(lookups).toHaveLength(2)
    expect(await getRow(id)).toMatchObject({ mbWorkId: 'w-dry', mbStatus: 'done', spotifyUrl: null })
  })

  it('work のある recording 自身の Spotify を採用する', async () => {
    const id = await register('別録音', uniqueArtist())
    const own = 'https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAAA'
    await enrichSong(
      db,
      id,
      mb({
        a: [{ url: { resource: `https://open.spotify.com/track/${TRACK}` } }],
        b: [{ work: { id: 'w-own' } }, { url: { resource: own } }],
      }),
    )
    expect(await getRow(id)).toMatchObject({ mbWorkId: 'w-own', spotifyUrl: own })
  })

  it('work の無い候補の Spotify が競合したら保存しない', async () => {
    const id = await register('競合する録音', uniqueArtist())
    await enrichSong(
      db,
      id,
      mb({
        a: [{ url: { resource: `https://open.spotify.com/track/${TRACK}` } }],
        b: [{ url: { resource: 'https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAAA' } }],
      }),
    )
    expect(await getRow(id)).toMatchObject({ mbStatus: 'not_found', mbWorkId: null, spotifyUrl: null })
  })

  it('work が見つからなくても Spotify は保存する', async () => {
    const id = await register('未登録の曲', uniqueArtist())
    await enrichSong(db, id, mb({ a: [{ url: { resource: `https://open.spotify.com/track/${TRACK}` } }] }))
    const row = await getRow(id)
    expect(row?.mbStatus).toBe('not_found')
    expect(row?.spotifyUrl).toBe(`https://open.spotify.com/track/${TRACK}`)
  })
})

describe('統合で Spotify の曲ページを引き継ぐ', () => {
  it('同一作品でも録音 ID が異なる曲のリンクは移さない', async () => {
    const artist = uniqueArtist()
    const older = await register('蕾', artist)
    const newer = await register('蕾(つぼみ)', artist)
    await db.update(songs).set({ appleMusicUrl: 'https://music.apple.com/jp/song/test/123' }).where(eq(songs.id, older))
    await db
      .update(songs)
      .set({
        appleMusicUrl: 'https://music.apple.com/jp/song/test/124',
        spotifyUrl: `https://open.spotify.com/track/${TRACK}`,
      })
      .where(eq(songs.id, newer))
    await mergeSong(db, newer, older)
    expect((await getRow(older))?.spotifyUrl).toBeNull()
    expect((await getRow(newer))?.mergedInto).toBe(older)
  })

  it('統合先に無ければ統合元のものを引き継ぐ', async () => {
    const artist = uniqueArtist()
    const older = await register('蕾', artist)
    const newer = await register('蕾(つぼみ)', artist)
    await db
      .update(songs)
      .set({ spotifyUrl: `https://open.spotify.com/track/${TRACK}` })
      .where(eq(songs.id, newer))
    await mergeSong(db, newer, older)
    expect((await getRow(older))?.spotifyUrl).toBe(`https://open.spotify.com/track/${TRACK}`)
  })

  it('統合先に既にあれば上書きしない', async () => {
    const artist = uniqueArtist()
    const older = await register('糸', artist)
    const newer = await register('糸（独唱）', artist)
    const own = 'https://open.spotify.com/track/AAAAAAAAAAAAAAAAAAAAAA'
    await db.update(songs).set({ spotifyUrl: own }).where(eq(songs.id, older))
    await db
      .update(songs)
      .set({ spotifyUrl: `https://open.spotify.com/track/${TRACK}` })
      .where(eq(songs.id, newer))
    await mergeSong(db, newer, older)
    expect((await getRow(older))?.spotifyUrl).toBe(own)
  })
})
