import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const backend = process.env.BACKEND_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [vue()],
  server: {
    host: true, // reachable from phones on the LAN
    proxy: {
      '/api': backend,
      '/socket.io': { target: backend, ws: true },
    },
  },
});
