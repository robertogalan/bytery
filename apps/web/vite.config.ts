import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** `vite build` is the live app (talks to the server). `vite build --mode demo` is the static recording. */
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react()],
  resolve: { alias: { '@core': fileURLToPath(new URL('../../packages/core/src', import.meta.url)) } },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4400',
      '/ws': { target: 'ws://127.0.0.1:4400', ws: true },
      '/shots': 'http://127.0.0.1:4400',
    },
  },
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist', emptyOutDir: true },
}));
