import { defineConfig } from 'vite';
import tailwind from '@tailwindcss/vite';
export default defineConfig({
  plugins: [tailwind()],
  server: {
    strictPort: true,
    proxy: {
      '/api/v1': 'http://127.0.0.1:4000',
      '/socket.io': { target: 'http://127.0.0.1:4000', ws: true },
    },
  },
});
