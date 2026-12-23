/// <reference types="vitest" />
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  build: {
    // ชุดภาษาของตัวอ่านรูปต้องคงชื่อไฟล์เดิม (tesseract.js ต่อชื่อเอง) จึงแยกโฟลเดอร์ตามรุ่นแทนการใส่ hash; เปลี่ยนรุ่นชุดภาษาแล้วเปลี่ยนเลขนี้
    rollupOptions: { output: { assetFileNames: (a) => ((a.names ?? [a.name]).some((n) => n?.endsWith('.traineddata.gz')) ? 'assets/ocr-1/[name][extname]' : 'assets/[name]-[hash][extname]') } },
  },
  plugins: [
    preact(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
      workbox: {
        // ตัวอ่านรูป (ราว 8 MB) ไม่โหลดล่วงหน้า: เก็บไว้ในเครื่องหลังใช้ครั้งแรก แล้วใช้ต่อได้ตอนไม่มีเน็ต
        globIgnores: ['**/tesseract-core*', '**/worker.min*'],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(tesseract-core|worker\.min|ocr-).*(js|gz)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'slip-reader', expiration: { maxEntries: 10 }, cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-css' },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-files',
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'การเงินของฉัน',
        short_name: 'การเงิน',
        display: 'standalone',
        lang: 'th',
        start_url: './',
        scope: './',
        theme_color: '#F5EEDF',
        background_color: '#F5EEDF',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
  },
});
