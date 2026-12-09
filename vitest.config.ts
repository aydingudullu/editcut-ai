import path from 'path';
import { defineConfig } from 'vitest/config';

// Kept separate from vite.config.ts so unit tests don't load the React/Tailwind plugins.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
