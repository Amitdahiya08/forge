import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// FORGE_PORT is the API server's port, FORGE_WEB_PORT this dev server's (defaults 4600 / 4601).
const apiPort = Number(process.env.FORGE_PORT ?? 4600);
const webPort = Number(process.env.FORGE_WEB_PORT ?? 4601);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: webPort,
    strictPort: true,
    proxy: { "/api": { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
  },
  build: { outDir: "dist", chunkSizeWarningLimit: 4000 },
});
