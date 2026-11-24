// Test-only: lets Node import extension modules that read Vite's import.meta.env
// (replaced at build time by Vite). See vite-env-hooks.mjs.
import { register } from 'node:module';

register('./vite-env-hooks.mjs', import.meta.url);
