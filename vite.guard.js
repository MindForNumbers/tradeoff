import process from 'node:process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { loadEnv } from 'vite'

/*
 * Build output guard. After a build, reads every output file (including files copied from
 * public/) and fails the build if:
 *   forbid:  any of these env values appears (e.g. the App Check debug token on Hosting)
 *   require: any of these env values is missing (e.g. the reCAPTCHA site key on Hosting)
 * `when(outDir)` limits a rule set to some builds (the dashboard builds to dist/ and hosting-dist/).
 */
export function outputGuard({ envDir, forbid = [], require = [], when = () => true }) {
  let outDir = 'dist'
  let root = process.cwd()
  return {
    name: 'tradeoff-output-guard',
    apply: 'build',
    configResolved(config) {
      root = config.root
      outDir = config.build.outDir
    },
    closeBundle() {
      const dir = outDir.startsWith('/') ? outDir : join(root, outDir)
      if (!when(dir)) return
      const env = loadEnv('production', envDir, 'VITE_')
      const walk = (d) => readdirSync(d).flatMap((name) => {
        const p = join(d, name)
        return statSync(p).isDirectory() ? walk(p) : [p]
      })
      const files = walk(dir).map((file) => ({ file, body: readFileSync(file) }))
      const label = relative(process.cwd(), dir) || dir
      for (const key of forbid) {
        const value = env[key]
        if (!value || value.length < 8) continue
        const leaks = files.filter((f) => f.body.includes(value)).map((f) => relative(dir, f.file))
        if (leaks.length) throw new Error(`${key} found in build output (${label}): ${leaks.join(', ')}`)
        console.log(`  ✓ no ${key} in ${label}/`)
      }
      for (const key of require) {
        const value = env[key]
        if (!value) throw new Error(`${key} is not set (.env.local), but ${label}/ needs it`)
        if (!files.some((f) => f.body.includes(value))) throw new Error(`${key} is missing from the build output (${label})`)
        console.log(`  ✓ ${key} in ${label}/`)
      }
    },
  }
}
