/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Tauri expects a fixed port and must see Rust compile errors, so no screen clearing.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**', '**/core/**', '**/.deaddrop-dev/**'] },
    // Dev bridge: the browser UI reaches the real core (npm run core:dev) on 127.0.0.1 only.
    proxy: { '/__core': { target: 'http://127.0.0.1:1421', changeOrigin: true, rewrite: () => '/rpc' } },
  },
  test: { environment: 'node' },
})
