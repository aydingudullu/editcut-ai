import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Serves (dev) and copies (build) the MediaPipe WASM runtime from
      // node_modules to /mediapipe/wasm, so face tracking needs no CDN and the
      // runtime always matches the installed @mediapipe/tasks-vision version.
      {
        name: 'mediapipe-wasm',
        configureServer(server: {middlewares: {use: (fn: (req: {url?: string}, res: {setHeader: (k: string, v: string) => void; end: (b: Buffer) => void}, next: () => void) => void) => void}}) {
          const wasmDir = path.resolve(__dirname, 'node_modules/@mediapipe/tasks-vision/wasm');
          server.middlewares.use((req, res, next) => {
            const m = req.url?.match(/^\/mediapipe\/wasm\/([\w.-]+)(?:\?.*)?$/);
            const file = m ? path.join(wasmDir, m[1]) : '';
            if (!m || !fs.existsSync(file)) return next();
            res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
            res.end(fs.readFileSync(file));
          });
        },
        closeBundle(): void {
          const wasmDir = path.resolve(__dirname, 'node_modules/@mediapipe/tasks-vision/wasm');
          const out = path.resolve(__dirname, 'dist/mediapipe/wasm');
          if (fs.existsSync(path.resolve(__dirname, 'dist')) && fs.existsSync(wasmDir)) {
            fs.cpSync(wasmDir, out, {recursive: true, force: true});
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                // React rarely changes between releases: keep it in its own
                // long-cacheable chunk instead of inside the app bundle.
                name: 'react-vendor',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              },
            ],
          },
        },
      },
    },
    // The meaning-index worker lazy-loads transformers.js: needs ES module workers.
    worker: {
      format: 'es' as const,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
