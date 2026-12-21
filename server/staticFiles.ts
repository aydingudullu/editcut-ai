/** Serves the built client: compressed, with long-lived caching for content-hashed files. */
import path from 'node:path';
import compression from 'compression';
import express from 'express';

export function registerStaticClient(
  app: express.Express,
  distDir: string,
  options: { compress?: boolean } = {}
): void {
  // Mounted after the API routes, so it never buffers their event streams.
  if (options.compress !== false) app.use(compression());

  const hashedDir = path.join(distDir, 'assets') + path.sep;
  app.use(
    express.static(distDir, {
      setHeaders(res, filePath) {
        // Vite puts a content hash in these names, so a changed file always has a new URL.
        // The rest (index.html, fonts, MediaPipe) keeps revalidating by ETag.
        if (filePath.startsWith(hashedDir) && /-[\w-]{8}\.\w+$/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  // SPA fallback. Express 4 (path-to-regexp 0.1) does not understand the
  // Express 5 '/{*splat}' syntax, so match with a regex and leave /api alone.
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}
