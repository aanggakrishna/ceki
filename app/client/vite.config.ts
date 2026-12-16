import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["pwa-icon.svg"],
      manifest: {
        id: "/",
        name: "Ceki Bali",
        short_name: "Ceki",
        description: "Main Ceki Bali online bersama teman atau berlatih melawan bot.",
        lang: "id-ID",
        start_url: "/",
        scope: "/",
        display: "standalone",
        display_override: ["standalone", "minimal-ui"],
        orientation: "any",
        background_color: "#081c19",
        theme_color: "#081c19",
        categories: ["games", "entertainment"],
        icons: [
          { src: "/pwa-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "/pwa-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" },
        ],
        shortcuts: [
          { name: "Main online", short_name: "Online", url: "/?mode=online" },
          { name: "Lawan bot", short_name: "Bot", url: "/?mode=offline" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2,jpg}"],
        globIgnores: ["**/lorelei-neutral.min-*.js", "**/bottts-neutral.min-*.js", "**/adventurer-neutral.min-*.js", "**/fun-emoji.min-*.js"],
        runtimeCaching: [{
          urlPattern: /\/assets\/(?:lorelei-neutral|bottts-neutral|adventurer-neutral|fun-emoji)\.min-[\w-]+\.js$/,
          handler: "CacheFirst",
          options: {
            cacheName: "ceki-avatar-styles",
            expiration: { maxEntries: 4, maxAgeSeconds: 31536000 },
            cacheableResponse: { statuses: [0, 200] },
          },
        }],
        navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/socket\.io(?:\/|$)/],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: {
      "@ceki/shared": resolve(__dirname, "../shared/src/index.ts"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3001",
      "/socket.io": {
        target: "http://localhost:3001",
        ws: true,
      },
    },
  },
});
