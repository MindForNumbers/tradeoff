import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// Builds the Chrome extension (separate from the dashboard app in vite.config.js).
//   npm run build:extension   -> extension-dist/
//   npm run watch:extension   -> rebuilds on change
// Content scripts can't be ES modules, so the content script is built as a single
// classic IIFE file, and manifest.json is copied next to it.

const manifestPath = fileURLToPath(new URL('./extension/manifest.json', import.meta.url))

function copyManifest() {
  return {
    name: 'tradeoff-copy-manifest',
    buildStart() {
      this.addWatchFile(manifestPath) // rebuild in watch mode when the manifest changes
    },
    generateBundle() {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) // fail the build on invalid JSON
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify(manifest, null, 2)}\n`,
      })
    },
  }
}

export default defineConfig({
  publicDir: false, // don't copy the dashboard's public/ (demo store, icons) into the extension
  plugins: [copyManifest()],
  build: {
    outDir: 'extension-dist',
    emptyOutDir: true,
    target: 'chrome120',
    minify: false, // readable output while the extension is in development
    lib: {
      entry: fileURLToPath(new URL('./extension/src/content.js', import.meta.url)),
      formats: ['iife'],
      name: 'TradeOffContent',
      fileName: () => 'content.js',
    },
  },
})
