import { defineConfig } from 'vite';
import fs from 'node:fs';
import react from '@vitejs/plugin-react';

const { version, buildNumber } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export default defineConfig({
  plugins: [react()],
  define: { __VERSION__: JSON.stringify(`${version} (${buildNumber})`) }, // shown in Settings, the same on every platform
  server: { proxy: { '/api': 'http://127.0.0.1:47311' } },
});
