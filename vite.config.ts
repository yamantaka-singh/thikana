import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { voidReact } from "@void/react/plugin";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { voidPlugin } from "void";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  plugins: [
    voidPlugin(),
    voidReact(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      // src/main.tsx registers through `virtual:pwa-register`.
      injectRegister: false,
      manifest: {
        name: "Thikana",
        short_name: "Thikana",
        description: "Find a free classroom right now.",
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#ffffff",
        icons: [{ src: "/favicon.svg", sizes: "any", type: "image/svg+xml" }],
      },
      workbox: {
        // Never answer API calls or Void's internal endpoints with the app shell.
        navigateFallbackDenylist: [/^\/api\//, /^\/__void\//],
      },
    }),
  ],
});
