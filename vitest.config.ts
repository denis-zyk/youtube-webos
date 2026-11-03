import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/kids-playlists/**/*.test.ts'],
    environment: 'happy-dom'
  }
});
