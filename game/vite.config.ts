import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative base so the build works at any subpath (e.g. GitHub Pages /<repo>/).
  base: './',
  plugins: [react()],
  server: {
    port: 5174,
  },
});
