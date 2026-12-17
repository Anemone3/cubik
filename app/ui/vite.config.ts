import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import vueDevTools from "vite-plugin-vue-devtools";

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), tailwindcss(), vueDevTools()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    // Same contract as nginx in Docker: the UI calls `/api/*` and the prefix is
    // stripped before the request reaches the Root.
    proxy: {
      "/api": {
        target: process.env.CUBIK_API_URL ?? "http://127.0.0.1:3000",
        rewrite: (path) => path.replace(/^\/api/, ""),
        // The live channel (`/api/events`) is a WebSocket.
        ws: true,
      },
    },
  },
});
