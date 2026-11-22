import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Builds what Firebase Hosting serves (firebase.json -> hosting-dist/):
//   extension-sign-in.html   the Chrome extension's Google sign-in page
// The dashboard is not part of this build.
//   npm run build:hosting   -> hosting-dist/
//   npm run deploy:hosting  -> build + firebase deploy --only hosting

const path = (p) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: path('./hosting'),
  envDir: path('./'), // same .env / .env.local as the dashboard; only VITE_* reach the bundle
  publicDir: false,
  plugins: [tailwindcss()],
  build: {
    outDir: path('./hosting-dist'),
    emptyOutDir: true,
    rolldownOptions: {
      input: { signIn: path('./hosting/extension-sign-in.html') },
    },
  },
})
