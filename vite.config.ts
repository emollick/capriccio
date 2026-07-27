import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from 'vite'

// Cloud-synced folders (Dropbox, OneDrive, …) lock files mid-write and break
// Vite's dependency optimizer; keep its cache in the OS temp dir there.
const cloudSynced = /dropbox|onedrive|google drive/i.test(process.cwd())

export default defineConfig({
  cacheDir: cloudSynced ? join(tmpdir(), 'capriccio-vite-cache') : 'node_modules/.vite',
  server: cloudSynced ? { watch: { usePolling: true, interval: 400 } } : undefined,
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
    target: 'es2020',
  },
})
