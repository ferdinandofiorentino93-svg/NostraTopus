import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // In production the project base stays /NostraTopus/. The preview build
  // is mounted below /NostraTopus/preview/ without changing the app router.
  base: process.env.CAPACITOR_BUILD === "true"
    ? "./"
    : process.env.VITE_BASE_PATH || (process.env.GITHUB_ACTIONS === "true" ? "/NostraTopus/" : "/"),
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("/node_modules/")) return undefined;

          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/scheduler/")
          ) return "react-vendor";

          if (id.includes("/node_modules/@supabase/")) return "supabase-vendor";
          return undefined;
        }
      }
    }
  }
});
