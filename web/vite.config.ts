import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type UserConfig } from 'vite-plus'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { NAVIGATION_FALLBACK_DENYLIST } from './src/lib/navigation-fallback'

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
              // `autoUpdate` lets a new service worker activate and take over
              // without waiting for a manual "Muat ulang" tap, so a returning
              // visitor cannot stay pinned to an old build (#1047).
              registerType: 'autoUpdate',
              injectRegister: 'script-defer',
              manifest: {
                id: '/',
                scope: '/',
                lang: 'id',
                name: 'RumaQ',
                short_name: 'RumaQ',
                description: 'Cek harga promo terverifikasi, pantauan, dan daftar belanja.',
                theme_color: '#1A1513',
                background_color: '#1A1513',
                display: 'standalone',
                orientation: 'any',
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
                shortcuts: [
                  {
                    name: 'Cari Promo',
                    short_name: 'Promo',
                    description: 'Cari dan filter promo terverifikasi',
                    url: '/promos',
                    icons: [{ src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
                  },
                  {
                    name: 'Lihat Brosur',
                    short_name: 'Brosur',
                    description: 'Telusuri brosur resmi yang sedang berlaku',
                    url: '/campaigns',
                    icons: [{ src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
                  },
                  {
                    name: 'Daftar Belanja',
                    short_name: 'Belanja',
                    description: 'Buka daftar belanja dan favoritmu',
                    url: '/shopping',
                    icons: [{ src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
                  },
                ],
              },
              workbox: {
                globPatterns: [
                  'assets/**/*.{js,css,woff2,svg,png}',
                  'index.html',
                  'privacy/index.html',
                  'credits/index.html',
                  'manifest.webmanifest',
                  'icon-*.png',
                  'apple-touch-icon.png',
                  'logo-rumaq-v3.svg',
                ],
                // vite-plugin-pwa only derives these from `autoUpdate` when
                // `injectRegister` is `'auto'`/unset; it is `'script-defer'`
                // here, so declare the auto-activation flags explicitly.
                skipWaiting: true,
                clientsClaim: true,
                navigateFallback: '/index.html',
                navigateFallbackDenylist: NAVIGATION_FALLBACK_DENYLIST,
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
          // Never emit public source maps: production serves dist/client/assets
          // at /assets/*, and a .js.map carries sourcesContent (full client
          // source) to anyone who requests it (#1147). Dev-server sourcemaps
          // are unaffected (server.sourcemap, not build.sourcemap).
          sourcemap: false,
          chunkSizeWarningLimit: 1000,
        },
    ssr: {
      noExternal: true,
      target: 'webworker',
      resolve: {
        conditions: ['workerd', 'edge-light'],
      },
    },
    resolve:
      isTest || isSsrBuild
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
