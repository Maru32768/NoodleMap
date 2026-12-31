import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type PluginOption } from "vite";
import checker from "vite-plugin-checker";
import { VitePWA } from "vite-plugin-pwa";
import { thirdPartyLicenses } from "./third-party-licenses.ts";

const rootDir = dirname(fileURLToPath(import.meta.url));
const basemapOrigin = "https://tiles.noodle-map.marulabs.dev";

const readDevHttpsFile = (path: string) => {
  const absolutePath = resolve(rootDir, path);

  if (!existsSync(absolutePath)) {
    throw new Error(`HTTPS certificate file not found: ${absolutePath}`);
  }

  return readFileSync(absolutePath);
};

// The type-check overlay, the service worker and the license list only make sense for the real app;
// Vitest and Storybook reuse this config without them.
export function withoutAppOnlyPlugins(plugins: PluginOption[] = []) {
  return plugins
    .flat()
    .filter(
      (plugin) =>
        !(
          plugin &&
          "name" in plugin &&
          /^(vite-plugin-(checker|pwa)|noodlemap-third-party-licenses)/.test(
            plugin.name,
          )
        ),
    );
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, rootDir, "");
  const httpsKey = env.DEV_HTTPS_KEY;
  const httpsCert = env.DEV_HTTPS_CERT;
  const useHttps = mode === "https";
  // Where /api goes in dev and preview; e2e points it at its own backend port.
  const apiProxyTarget =
    env.API_PROXY_TARGET || `http://localhost:${env.SERVER_PORT || 8888}`;

  if (useHttps && (!httpsKey || !httpsCert)) {
    throw new Error(
      "HTTPS dev server requires DEV_HTTPS_KEY and DEV_HTTPS_CERT in web/.env",
    );
  }

  return {
    build: {
      outDir: "build/client",
      rollupOptions: {
        input: {
          main: resolve(rootDir, "index.html"),
          admin: resolve(rootDir, "admin/index.html"),
        },
      },
      target: "esnext",
    },
    plugins: [
      react({
        babel: {
          plugins: ["babel-plugin-react-compiler"],
        },
      }),
      command === "serve" &&
        checker({
          typescript: true,
          eslint: {
            lintCommand: 'eslint "./src/**/*.{ts,tsx}"',
            useFlatConfig: true,
          },
        }),
      VitePWA({
        registerType: "autoUpdate",
        workbox: {
          cleanupOutdatedCaches: true,
          globPatterns: [
            "**/*.{js,wasm,css,png,svg,ico,webp,woff,woff2}",
            "index.html",
          ],
          // Pages open from the cached shell without waiting for the network; a deploy shows on the visit after.
          navigateFallback: "index.html",
          navigateFallbackDenylist: [
            // Workbox matches the path with its query; React Router ignores case.
            /^\/(api|admin|r|maps|health)([/?]|$)/i,
            /^[^?]*\/[^/?]+\.[^/?]+(\?|$)/,
          ],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/protomaps\.github\.io\/basemaps-assets\//,
              handler: "CacheFirst",
              options: {
                cacheName: "basemap-assets",
                expiration: {
                  maxEntries: 2000,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                  purgeOnQuotaError: true,
                },
              },
            },
            {
              urlPattern:
                /^https:\/\/images\.noodle-map\.marulabs\.dev\/meal-records\/[^/]+\/[^/]+-thumb\.jpg$/,
              handler: "CacheFirst",
              options: {
                cacheName: "shop-thumbnails",
                // <img> asks without CORS, and an opaque response counts several MB against the storage quota.
                // Chrome hands a CORS request the copy an <img> cached without CORS headers, despite Vary: Origin;
                // revalidating it gets a 304 that carries them.
                fetchOptions: {
                  mode: "cors",
                  credentials: "omit",
                  cache: "no-cache",
                },
                expiration: {
                  maxEntries: 1000,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                  purgeOnQuotaError: true,
                },
                plugins: [
                  {
                    // Offline, or where the CORS request fails, show what the browser can give, uncached.
                    handlerDidError: ({ request }) => fetch(request),
                  },
                ],
              },
            },
          ],
        },
        includeAssets: [
          "favicon.png",
          "manifest.webmanifest",
          "admin-manifest.webmanifest",
          "pwa-192.png",
          "pwa-512.png",
          "admin-pwa-192.png",
          "admin-pwa-512.png",
        ],
        manifest: false,
      }),
      thirdPartyLicenses(rootDir),
    ],
    resolve: {
      alias: [
        { find: "@", replacement: "/src" },
        // The default build also carries the worker code, which the map loads separately (pmtiles-protocol.ts).
        {
          find: /^maplibre-gl$/,
          replacement: "maplibre-gl/dist/maplibre-gl-csp.js",
        },
      ],
    },
    server: {
      https: useHttps
        ? {
            key: readDevHttpsFile(httpsKey),
            cert: readDevHttpsFile(httpsCert),
          }
        : undefined,
      proxy: {
        "/api": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
        "/maps": {
          target: basemapOrigin,
          changeOrigin: true,
        },
      },
      allowedHosts: [".ngrok-free.app"],
    },
  };
});
