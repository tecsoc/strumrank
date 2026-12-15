# strumrank

弾き語りしたい曲を、難しさ別に探せるランキングサイトです。人気はいいねの数、難しさは弾き語りした人の評価で決まります。

https://strumrank.tecsoc.workers.dev

## 構成

- 画面: React 19 + TanStack Router / Query + Tailwind CSS v4（Workers の静的アセットで配信）
- API: Hono on Cloudflare Workers（`/api/*` のみ Worker が処理）
- DB: Cloudflare D1 + Drizzle ORM（マイグレーションは `drizzle/`）
- 曲の検索はブラウザから iTunes Search API を呼び、表記ゆれは MusicBrainz の作品 ID で名寄せします（Cron で1分1件）
- 不正投票対策: Cloudflare Turnstile、署名付きの投票者 cookie、回線ごとの上限、Rate Limiting

すべて Cloudflare の無料プランの範囲で動きます。

### Spotify の曲リンク

- 保存済みの曲リンクがあれば直接開きます。曲の詳細を表示しただけでは照会しません。
- 新規登録後はブラウザで [iTunes Search API](https://performance-partners.apple.com/search-api) と [ReccoBeats](https://reccobeats.com/docs/documentation/terms-of-service) を使います。Spotify の開発者登録や有料 API は不要です。Apple には曲・アルバムの ID または商品コード、ReccoBeats には Apple で確認した曲名・歌手名・アルバム名または候補 ID を送ります。
- Apple 曲 ID がある場合はブラウザで照合し、確認できたリンクをそのブラウザで使います。公開リンクは保存しません。Apple 曲 ID がない場合のみ、従来の MusicBrainz 名寄せで得た URL 候補を公開リンクに使います。Spotify 専用の定期処理や再試行はありません。
- 登録時は曲名・歌手・長さ・日本での配信・収録盤を確認します。同じ録音の再収録やコンピレーションなどは、商品コード（UPC）の逆引きと全音源の照合で盤を絞ります。特典映像があり、逆引きが0件の場合は、同じ発売日で同一歌手の音源3曲以上がすべて一致した場合に限って採用します。照会は1回の処理につき最大7リクエスト、12秒までです。
- 曲ページの表示時は保存済みの情報を使います。未確定の場合は「Spotify で探す」を押したときだけ登録時と同じ厳格な照合を最大3秒行います。確認できなければ曲名と歌手名で検索します。処理済みの既存曲を一括で照合し直すことはありません。

## 開発

Node.js と pnpm は `package.json` の `engines` に合うバージョンを使います。標準バージョンは `volta.node` と `packageManager` に指定しています。Node.js は開発・テスト・ビルド・デプロイに使い、本番の API は Cloudflare Workers で動きます。

```sh
pnpm install --frozen-lockfile
pnpm audit
cp .dev.vars.example .dev.vars   # Turnstile のテストキーとローカル用の秘密値
pnpm db:migrate:local
pnpm dev
```

| コマンド | 内容 |
|---|---|
| `pnpm test` | Workers ランタイム上のテスト（vitest） |
| `pnpm typecheck` | 型チェック |
| `pnpm lint` | Biome |
| `pnpm db:generate --name <名前>` | スキーマ変更からマイグレーションを生成 |

## デプロイ

開発と同じバージョン設定を使い、依存関係の脆弱性を確認してからデプロイします。

```sh
pnpm install --frozen-lockfile
pnpm audit
pnpm db:migrate:remote
pnpm deploy
```

本番の秘密値は `wrangler secret put TURNSTILE_SECRET` と `wrangler secret put VOTER_SECRET` で登録します。

## 外部サービスについて

非公式の個人サイトです。各音楽サービスとは提携していません。Apple Music は Apple Inc.、Spotify は Spotify AB の商標です。歌詞やコード譜の本文は掲載せず、外部サイトへのリンクのみを置いています。
