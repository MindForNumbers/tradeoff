import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { outputGuard } from './vite.guard.js'

const envDir = fileURLToPath(new URL('./', import.meta.url))

// The dashboard (and public/: the demo store, favicons). `npm run build:hosting` builds it
// into hosting-dist/ together with the extension sign-in page.
// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Anything built for Hosting: never the debug token.
    outputGuard({ envDir, forbid: ['VITE_APPCHECK_DEBUG_TOKEN'] }),
    // The hosted dashboard needs its reCAPTCHA Enterprise key for App Check (S2).
    outputGuard({ envDir, require: ['VITE_RECAPTCHA_ENTERPRISE_SITE_KEY'], when: (dir) => dir.endsWith('hosting-dist') }),
  ],
})
