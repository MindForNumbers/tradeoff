import { readFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { build, defineConfig, loadEnv } from 'vite'
import { outputGuard } from './vite.guard.js'

// Builds the Chrome extension (separate from the dashboard app in vite.config.js).
//   npm run build:extension   -> extension-dist/
//   npm run watch:extension   -> rebuilds on change
//
// Output:
//   overlay.html + assets/   the overlay page (React + Tailwind), built as a normal Vite page
//   offscreen.html + assets/ the offscreen document that hosts the engine (Firebase, Gemini Nano)
//   popup.html + assets/     the toolbar popup (React + Tailwind), no Firebase
//   icons/                   copied from extension/public/icons (npm run icons regenerates them)
//   background.js            the MV3 service worker (ES module)
//   content.js               the content script, built as ONE classic IIFE file (content
//                            scripts can't be ES modules) by a nested build, see contentScript()
//   manifest.json            copied from extension/manifest.json

const path = (p) => fileURLToPath(new URL(p, import.meta.url))
// A dev build (watch mode, or TRADEOFF_DEV=1): the content script logs totals and page addresses.
const DEV_LOGS = process.argv.includes('--watch') || process.env.TRADEOFF_DEV === '1'
const TARGET = 'chrome120'

function copyManifest() {
  const manifestPath = path('./extension/manifest.json')
  return {
    name: 'tradeoff-copy-manifest',
    buildStart() {
      this.addWatchFile(manifestPath) // rebuild in watch mode when the manifest changes
    },
    generateBundle() {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) // fail the build on invalid JSON
      // The hosted sign-in page (messages.js SIGN_IN_ORIGIN) must be allowed to message the extension.
      const { VITE_FIREBASE_PROJECT_ID: projectId } = loadEnv('extension', path('./'), 'VITE_')
      const signInMatch = `https://${projectId}.web.app/*`
      if (!manifest.externally_connectable?.matches?.includes(signInMatch)) {
        this.error(`manifest.json externally_connectable.matches must include ${signInMatch}`)
      }
      // The hosted demo store (stores.js HOSTED_DEMO_HOST) needs the content script and the overlay.
      const demoMatch = `https://${projectId}.web.app/demo-store/*`
      if (!manifest.content_scripts?.[0]?.matches?.includes(demoMatch)) {
        this.error(`manifest.json content_scripts matches must include ${demoMatch}`)
      }
      if (!manifest.web_accessible_resources?.[0]?.matches?.includes(`https://${projectId}.web.app/*`)) {
        this.error(`manifest.json web_accessible_resources matches must include https://${projectId}.web.app/*`)
      }
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify(manifest, null, 2)}\n`,
      })
    },
  }
}

/**
 * Builds extension/src/content.js as a single IIFE with a nested Vite build and
 * emits it as content.js. Its source files are added to the watch list, so
 * watch mode rebuilds it when they change.
 */
function contentScript() {
  let code = ''
  return {
    name: 'tradeoff-content-script',
    async buildStart() {
      const result = await build({
        configFile: false,
        logLevel: 'warn',
        define: { __TRADEOFF_DEV__: JSON.stringify(DEV_LOGS) },
        publicDir: false,
        build: {
          write: false,
          emptyOutDir: false,
          target: TARGET,
          minify: false, // readable output while the extension is in development
          lib: {
            entry: path('./extension/src/content.js'),
            formats: ['iife'],
            name: 'TradeOffContent',
            fileName: () => 'content.js',
          },
        },
      })
      const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output)
      const chunk = outputs.find((file) => file.type === 'chunk' && file.isEntry)
      if (!chunk) this.error('Content script build produced no entry chunk')
      code = chunk.code
      for (const id of chunk.moduleIds ?? Object.keys(chunk.modules ?? {})) {
        if (!id.startsWith('\0')) this.addWatchFile(id)
      }
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'content.js', source: code })
    },
  }
}

export default defineConfig({
  // MODE === 'extension' switches firebaseCore.js to the App Check debug provider
  // (reCAPTCHA can't run in an extension page). It's replaced at build time, so the
  // dashboard build never contains that branch or the debug token.
  mode: 'extension',
  root: path('./extension'),
  // Read .env / .env.local from the project root (same values as the dashboard),
  // not from extension/. Only VITE_* variables are exposed to the bundle.
  envDir: path('./'),
  base: './', // relative asset URLs inside chrome-extension://<id>/
  // The extension's own public/ (icons). The dashboard's public/ (demo store) stays out.
  publicDir: path('./extension/public'),
  plugins: [
    react(),
    tailwindcss(),
    contentScript(),
    copyManifest(),
    // reCAPTCHA can't run in an extension: its site key belongs to the hosted dashboard only.
    outputGuard({ envDir: path('./'), forbid: ['VITE_RECAPTCHA_ENTERPRISE_SITE_KEY'] }),
  ],
  build: {
    outDir: path('./extension-dist'),
    emptyOutDir: true,
    target: TARGET,
    rolldownOptions: {
      input: {
        overlay: path('./extension/overlay.html'), // checkout overlay (iframe), no Firebase
        offscreen: path('./extension/offscreen.html'), // hosts the engine + Firebase
        popup: path('./extension/popup.html'), // toolbar popup, no Firebase
        background: path('./extension/src/background.js'), // MV3 service worker (type: module)
      },
      output: {
        // The manifest points at background.js, so it must keep a fixed name at the root.
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
})
