// Bundles server.ts into a single production-ready server.js at the repo root.
// The output sits next to dist/ so server.ts's `path.resolve(__dirname, 'dist')`
// keeps working. npm packages stay external (installed via node_modules), and
// NODE_ENV is baked in as "production" so `npm start` serves the built client
// instead of booting the Vite dev middleware, on every OS without cross-env.
import { build } from 'esbuild';

await build({
  entryPoints: ['server.ts'],
  outfile: 'server.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  sourcemap: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
});
