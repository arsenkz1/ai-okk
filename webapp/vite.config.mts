import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/app/",
  plugins: [react()],
  build: {
    // Next to the server build; served by src/miniapp/router.ts.
    outDir: "../dist/webapp",
    emptyOutDir: true,
    // Telegram opens the page in the system WebView, which on older phones
    // lags years behind the browser.
    target: ["es2020", "chrome87", "safari14"],
  },
  server: {
    proxy: { "/api/app": "http://localhost:3000" },
  },
});
