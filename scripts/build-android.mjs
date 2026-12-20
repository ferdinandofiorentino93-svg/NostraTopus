import { build } from "vite";

// GitHub Pages uses /NostraTopus/; the APK must use relative paths inside
// Capacitor's local WebView origin instead.
process.env.CAPACITOR_BUILD = "true";
await build();
