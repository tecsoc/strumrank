import { cloudflare } from '@cloudflare/vite-plugin'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ command, isPreview }) => ({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routesDirectory: './src/client/routes',
      generatedRouteTree: './src/client/routeTree.gen.ts',
    }),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    cloudflare({
      // ローカルの曲追加でも db:migrate:local と同じ D1 と .dev.vars のテスト用設定を使う。
      // ビルドでは cloudflare.config.ts の本番設定をそのまま使う。
      persistState: { path: '.wrangler/state' },
      config: (config) => {
        if (command !== 'serve' || isPreview) return config
        return {
          ...config,
          worker: {
            ...config.worker,
            env: {
              ...config.worker.env,
              TURNSTILE_SITE_KEY: { type: 'secret' },
              TURNSTILE_HOSTNAME: { type: 'secret' },
            },
          },
        }
      },
    }),
  ],
}))
