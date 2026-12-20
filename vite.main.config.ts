import path from "node:path";

import { defineConfig } from "vite";

// https://vitejs.dev/config
// oxlint-disable-next-line import/no-default-export
export default defineConfig({
  build: {
    rollupOptions: {
      external: ["sql.js/dist/sql-wasm-inline.js"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
