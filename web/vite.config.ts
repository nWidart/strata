import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative asset paths, so the same build works in the desktop app and under any path on a static
  // host. Routes live in the hash, so every page is index.html.
  base: './',
  // Lets the app import fixtures from ../fixtures (the bundled sample model, from M2).
  server: { fs: { allow: ['..'] } },
});
