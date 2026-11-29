// Node module hook (tests only): gives our own source files a stand-in for
// import.meta.env, which Vite fills in at build time, and compiles .jsx files (React
// components) with Vite's own transform, so component tests can render them in jsdom.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const TEST_ENV = { VITE_FIREBASE_PROJECT_ID: 'test-project', DEV: false, PROD: true, MODE: 'test' };
const withEnv = (source) => (source.includes('import.meta.env') ? source.replaceAll('import.meta.env', `(${JSON.stringify(TEST_ENV)})`) : source);

let transformWithOxc = null;

export async function load(url, context, nextLoad) {
  if (url.startsWith('file:') && !url.includes('/node_modules/') && /\.jsx(\?.*)?$/.test(url)) {
    const filename = fileURLToPath(url.replace(/\?.*$/, ''));
    transformWithOxc ??= (await import('vite')).transformWithOxc;
    const { code } = await transformWithOxc(await readFile(filename, 'utf8'), filename, { lang: 'jsx', jsx: { runtime: 'automatic' } });
    return { format: 'module', source: withEnv(code), shortCircuit: true };
  }
  const result = await nextLoad(url, context);
  if (!url.startsWith('file:') || url.includes('/node_modules/') || !/\.m?js(\?.*)?$/.test(url)) return result;
  const source = String(result.source ?? '');
  if (!source.includes('import.meta.env')) return result;
  return { ...result, source: withEnv(source) };
}
