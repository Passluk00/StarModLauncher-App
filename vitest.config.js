import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['main/**/*.js'],
      exclude: ['node_modules', 'dist', 'test'],
      all: true,
      thresholds: {
        'main/utils/**': {
          lines: 90,
          functions: 90,
          branches: 85,
          statements: 88
        }
      }
    },
    testTimeout: 10000,
    hookTimeout: 10000
  }
});
