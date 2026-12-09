// Bundles server.ts for production.
//
//   node scripts/build-server.mjs            -> server.js (npm start)
//   node scripts/build-server.mjs --sidecar  -> src-tauri/sidecar/server.mjs
//
// The default build sits next to dist/ so server.ts's
// `path.resolve(__dirname, 'dist')` keeps working; npm packages stay external
// and are loaded from node_modules.
//
// The sidecar build inlines every npm package so the desktop app only needs
// the Node binary plus this one file (and a copy of dist/ beside it).
//
// Both builds bake NODE_ENV="production" in, so the server serves the built
// client instead of booting the Vite dev middleware, on every OS.
import { build } from 'esbuild';

const sidecar = process.argv.includes('--sidecar');

await build({
  entryPoints: ['server.ts'],
  outfile: sidecar ? 'src-tauri/sidecar/server.mjs' : 'server.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: !sidecar,
  minify: sidecar,
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
  ...(sidecar
    ? {
        // vite is only imported in development mode.
        external: ['vite'],
        // Inlined CommonJS packages call require() for Node built-ins.
        banner: {
          js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
        },
      }
    : { packages: 'external' }),
});
