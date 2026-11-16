import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Geliştirmede /api istekleri API sunucusuna yönlendirilir; üretimde aynı alan adından sunulur.
export default defineConfig({
  plugins: [react()],
  // Yazı tipleri ve diğer dosyalar data: adresi olarak gömülmez; içerik güvenlik politikası yalnızca 'self' kaynağına izin verir.
  build: { assetsInlineLimit: 0 },
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:3000' } },
  },
});
