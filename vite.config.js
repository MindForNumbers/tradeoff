import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { forbidDebugToken } from './vite.guard.js'

const envDir = fileURLToPath(new URL('./', import.meta.url))

// The dashboard (and public/: the demo store, favicons). `npm run build:hosting` builds it
// into hosting-dist/ together with the extension sign-in page.
// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), forbidDebugToken({ envDir })],
})
