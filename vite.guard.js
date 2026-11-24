import process from 'node:process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { loadEnv } from 'vite'

/*
 * Build guard for anything deployed to Firebase Hosting (dashboard, demo store, sign-in page):
 * fails the build if the App Check debug token appears in ANY output file, including files
 * copied from public/. The token belongs only in the Chrome extension's offscreen chunk.
 */
export function forbidDebugToken({ envDir }) {
  let outDir = 'dist'
  let root = process.cwd()
  return {
    name: 'tradeoff-forbid-debug-token',
    apply: 'build',
    configResolved(config) {
      root = config.root
      outDir = config.build.outDir
    },
    closeBundle() {
      const { VITE_APPCHECK_DEBUG_TOKEN: token } = loadEnv('production', envDir, 'VITE_')
      if (!token || token.length < 8) return
      const dir = outDir.startsWith('/') ? outDir : join(root, outDir)
      const walk = (d) => readdirSync(d).flatMap((name) => {
        const p = join(d, name)
        return statSync(p).isDirectory() ? walk(p) : [p]
      })
      const leaks = walk(dir).filter((file) => readFileSync(file).includes(token))
      if (leaks.length) {
        throw new Error(`App Check debug token found in hosted build output: ${leaks.map((f) => relative(dir, f)).join(', ')}`)
      }
      console.log(`  ✓ no App Check debug token in ${relative(process.cwd(), dir) || dir}/`)
    },
  }
}
