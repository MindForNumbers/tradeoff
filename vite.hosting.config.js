import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { outputGuard } from './vite.guard.js'

// Builds the Chrome extension's Google sign-in page (extension-sign-in.html) into
// hosting-dist/, next to the dashboard and demo store. `npm run build:hosting` builds the
// dashboard there first (vite.config.js), then this page without emptying the folder:
//   npm run build:hosting   -> hosting-dist/ (dashboard + /demo-store/ + sign-in page)
//   npm run deploy:hosting  -> build + firebase deploy --only hosting

const path = (p) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: path('./hosting'),
  envDir: path('./'), // same .env / .env.local as the dashboard; only VITE_* reach the bundle
  publicDir: false,
  plugins: [tailwindcss(), outputGuard({ envDir: path('./'), forbid: ['VITE_APPCHECK_DEBUG_TOKEN'] })],
  build: {
    outDir: path('./hosting-dist'),
    emptyOutDir: false, // the dashboard build (run first) already emptied it
    rolldownOptions: {
      input: { signIn: path('./hosting/extension-sign-in.html') },
    },
  },
})
