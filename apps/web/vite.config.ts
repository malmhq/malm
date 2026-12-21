import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Port 3100 is the API's default API_PORT. The proxy puts app and API on one origin locally.
const apiOrigin = 'http://localhost:3100';

export default defineConfig({
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    proxy: {
      '/v1': apiOrigin,
      '/api/auth': apiOrigin,
      '/health': apiOrigin,
    },
  },
});
