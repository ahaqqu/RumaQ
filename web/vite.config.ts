import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type UserConfig } from 'vite-plus'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { VitePWA } from 'vite-plugin-pwa'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ isSsrBuild, mode }): UserConfig => {
  const isTest = mode === 'test'

  return {
    plugins: [
      tailwindcss(),
      tanstackRouter({
        target: 'react',
        autoCodeSplitting: !isSsrBuild && !isTest,
      }),
      react(),
      ...(!isSsrBuild && !isTest
        ? [
            VitePWA({
              registerType: 'prompt',
              injectRegister: 'script-defer',
              manifest: {
                id: '/',
                scope: '/',
                name: 'RumaQ',
                short_name: 'RumaQ',
                description: 'Cek harga promo terverifikasi, pantauan, dan daftar belanja.',
                theme_color: '#f7f7f0',
                background_color: '#f7f7f0',
                display: 'standalone',
                start_url: '/',
                categories: ['shopping', 'productivity', 'utilities'],
                icons: [
                  { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
                  { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
                  {
                    src: '/icon-maskable-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
              },
              workbox: {
                globPatterns: [
                  'assets/**/*.{js,css,woff2,svg,png}',
                  'index.html',
                  'manifest.webmanifest',
                  'icon-*.png',
                ],
                navigateFallback: '/index.html',
                navigateFallbackDenylist: [
                  /^\/api\//,
                  /^\/account\//,
                  /^\/internal\//,
                  /^\/healthz$/,
                  /^\/readyz$/,
                  /^\/admin(\/|$)/,
                ],
                // Zero runtime caching of JSON APIs or private routes (§5.3)
                runtimeCaching: [],
              },
            }),
          ]
        : []),
    ] as UserConfig['plugins'],
    build: isSsrBuild
      ? {
          ssr: 'src/entry-server.tsx',
          outDir: 'dist/ssr',
          emptyOutDir: true,
          copyPublicDir: false,
          manifest: false,
          rolldownOptions: {
            output: {
              entryFileNames: 'entry-server.js',
              format: 'esm',
            },
          },
        }
      : {
          outDir: 'dist/client',
          emptyOutDir: true,
          manifest: true,
          sourcemap: true,
          chunkSizeWarningLimit: 1000,
        },
    ssr: {
      noExternal: true,
      target: 'webworker',
      resolve: {
        conditions: ['workerd', 'edge-light'],
      },
    },
    resolve: isTest
      ? {
          alias: {
            'virtual:pwa-register/react': path.resolve(
              __dirname,
              'src/__mocks__/virtual-pwa-register-react.ts'
            ),
          },
        }
      : undefined,
    server: {
      proxy: {
        '/api': { target: 'http://localhost:8095', changeOrigin: true },
        '/account': { target: 'http://localhost:8095', changeOrigin: true },
      },
    },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}'],
      setupFiles: ['src/test-setup.ts'],
      testTimeout: 15_000,
    },
  }
})
