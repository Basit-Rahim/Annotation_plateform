import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/** Proxy Kobo hosts so the browser can call the live API without CORS issues. */
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    proxy: {
      '/kobo-kf': {
        target: 'https://kf.kobotoolbox.org',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/kobo-kf/, ''),
      },
      '/kobo-eu': {
        target: 'https://eu.kobotoolbox.org',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/kobo-eu/, ''),
      },
      '/kobo-kc': {
        target: 'https://kc.kobotoolbox.org',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/kobo-kc/, ''),
      },
      '/kobo-kc-eu': {
        target: 'https://kc-eu.kobotoolbox.org',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/kobo-kc-eu/, ''),
      },
    },
  },
})
