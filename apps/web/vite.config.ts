import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The API runs separately on loopback; no CORS needed in dev.
    proxy: { '/api': 'http://127.0.0.1:8787', '/s': 'http://127.0.0.1:8787' },
  },
});
