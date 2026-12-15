import { bindings, defineConfig, triggers } from 'cf/config'

export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  worker: {
    name: 'strumrank',
    compatibilityDate: '2025-09-02',
    entrypoint: 'src/worker/index.ts',
    observability: {
      enabled: true,
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    triggers: [
      triggers.scheduled({
        schedule: '* * * * *',
      }),
    ],
    env: {
      TURNSTILE_SECRET: bindings.secret(),
      VOTER_SECRET: bindings.secret(),
      TURNSTILE_SITE_KEY: bindings.text('0x4AAAAAAFYdj0zb3ShxyvOL'),
      TURNSTILE_HOSTNAME: bindings.text('strumrank.tecsoc.workers.dev'),
      DB: bindings.d1({
        name: 'strumrank',
        id: '304a97dc-c7c9-4d01-98f5-ce79c3a0cb3b',
      }),
      REGISTER_LIMITER: bindings.rateLimit({
        namespace: '1001',
        simple: {
          limit: 10,
          period: 60,
        },
      }),
      VOTE_LIMITER: bindings.rateLimit({
        namespace: '1002',
        simple: {
          limit: 30,
          period: 60,
        },
      }),
      LIKE_LIMITER: bindings.rateLimit({
        namespace: '1003',
        simple: {
          limit: 60,
          period: 60,
        },
      }),
      SEARCH_LIMITER: bindings.rateLimit({
        namespace: '1004',
        simple: {
          limit: 120,
          period: 60,
        },
      }),
      READ_LIMITER: bindings.rateLimit({
        namespace: '1005',
        simple: {
          limit: 300,
          period: 60,
        },
      }),
      SESSION_LIMITER: bindings.rateLimit({
        namespace: '1006',
        simple: {
          limit: 20,
          period: 60,
        },
      }),
    },
    // D1 migrations remain applied separately with Wrangler using `wrangler.jsonc`.
  },
})
