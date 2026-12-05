import { defineConfig } from 'tsup';

// ESM bundle + .d.ts. Runtime deps (dexie, ngeohash) stay external.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  platform: 'browser',
});
