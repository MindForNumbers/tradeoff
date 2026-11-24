// Node module hook (tests only): gives our own source files a stand-in for
// import.meta.env, which Vite fills in at build time.
const TEST_ENV = { VITE_FIREBASE_PROJECT_ID: 'test-project', DEV: false, PROD: true, MODE: 'test' };

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (!url.startsWith('file:') || url.includes('/node_modules/') || !/\.m?js$/.test(url)) return result;
  const source = String(result.source ?? '');
  if (!source.includes('import.meta.env')) return result;
  return { ...result, source: source.replaceAll('import.meta.env', `(${JSON.stringify(TEST_ENV)})`) };
}
