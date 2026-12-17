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
        // The same sentence as index.html's meta description; a test keeps them equal.
        description:
          "Free lecture halls by block, no login. Sample timetable for now: not the real Chandigarh University schedule yet.",
        // A stable identity: the install survives a change of start_url.
        id: "/",
        start_url: "/",
        display: "standalone",
        categories: ["education", "utilities"],
        // Design tokens: cream background (src/index.css --background).
        background_color: "#FAF9F5",
        theme_color: "#FAF9F5",
        // Generated from public/logo.svg by @vite-pwa/assets-generator (see git log).
        icons: [
          { src: "/pwa-64x64.png", sizes: "64x64", type: "image/png" },
          { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // App shell, icons and the self-hosted woff2 fonts, so the app opens offline.
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        // Never answer API calls or Void's internal endpoints with the app shell.
        navigateFallbackDenylist: [/^\/api\//, /^\/__void\//, /\.txt$/],
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            // Fresh data first: an installed app must show new blocks and tonight's timetable on
            // the next launch, not one launch later. Offline, or after 3 s on a bad network, it
            // falls back to the last good copy. `no-cache` skips the browser's 5-minute HTTP copy.
            urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/api/"),
            handler: "NetworkFirst",
            options: {
              cacheName: "api",
              networkTimeoutSeconds: 3,
              fetchOptions: { cache: "no-cache" },
              // Never cache a 503 "not synced yet" or an opaque error as the last good copy.
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 30 },
            },
          },
        ],
      },
    }),
  ],
});
