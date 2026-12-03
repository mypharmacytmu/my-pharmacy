import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/my-pharmacy/',
  build: {
    rollupOptions: {
      input: {
        game: resolve('index.html'),
        admin: resolve('admin/index.html'),
      },
    },
  },
});
