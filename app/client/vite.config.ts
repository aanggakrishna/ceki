import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["pwa-icon.svg", "favicon.png", "apple-touch-icon.png", "pwa-badge.png", "ceki-logo.png", "push-sw.js"],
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
        background_color: "#0b331f",
        theme_color: "#0b331f",
        categories: ["games", "entertainment"],
        icons: [
          { src: "/pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/pwa-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [
          { name: "Main online", short_name: "Online", url: "/?mode=online" },
          { name: "Lawan bot", short_name: "Bot", url: "/?mode=offline" },
        ],
      },
      workbox: {
        // Firebase Cloud Messaging push and notification-click handlers.
        importScripts: ["/push-sw.js"],
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2,jpg}"],
        globIgnores: ["**/lorelei-neutral.min-*.js", "**/bottts-neutral.min-*.js", "**/adventurer-neutral.min-*.js", "**/fun-emoji.min-*.js"],
        runtimeCaching: [{
          urlPattern: /\/sounds\/card-(?:shuffle|deal|discard)\.mp3$/,
          handler: "CacheFirst",
          options: {
            cacheName: "ceki-card-effects",
            expiration: { maxEntries: 3, maxAgeSeconds: 31536000 },
            cacheableResponse: { statuses: [0, 200] },
          },
        }, {
          urlPattern: /\/assets\/(?:lorelei-neutral|bottts-neutral|adventurer-neutral|fun-emoji)\.min-[\w-]+\.js$/,
          handler: "CacheFirst",
          options: {
            cacheName: "ceki-avatar-styles",
            expiration: { maxEntries: 4, maxAgeSeconds: 31536000 },
            cacheableResponse: { statuses: [0, 200] },
          },
        }],
        navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/socket\.io(?:\/|$)/, /^\/storage(?:\/|$)/],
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
      "/storage": "http://localhost:3001",
      "/socket.io": {
        target: "http://localhost:3001",
        ws: true,
      },
    },
  },
});
