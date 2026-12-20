import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // GitHub Pages needs its project subpath; browser previews run at the domain root.
  base: process.env.CAPACITOR_BUILD === "true"
    ? "./"
    : process.env.GITHUB_ACTIONS === "true"
      ? "/NostraTopus/"
      : "/"
});