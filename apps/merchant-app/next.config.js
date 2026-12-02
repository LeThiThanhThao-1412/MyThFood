const withPWAInit = require("@ducanh2912/next-pwa").default;

const isDev = process.env.NODE_ENV === "development";

/**
 * PWA cho merchant-app — cache "bảo thủ": chỉ app shell + asset tĩnh + ảnh.
 * KHÔNG cache API, socket đơn hàng thời gian thực.
 */
const withPWA = withPWAInit({
  dest: "public",
  disable: isDev,
  register: true,
  cacheOnFrontEndNav: true,
  aggressiveFrontEndNavCaching: false,
  reloadOnOnline: true,
  extendDefaultRuntimeCaching: false,
  fallbacks: {
    document: "/~offline",
  },
  workboxOptions: {
    disableDevLogs: true,
    skipWaiting: true,
    clientsClaim: true,
    cleanupOutdatedCaches: true,
    runtimeCaching: [
      {
        urlPattern: /\/api\/v1\//i,
        handler: "NetworkOnly",
      },
      {
        urlPattern: /\/socket\.io\/|\/tracking\/|\/chat\//i,
        handler: "NetworkOnly",
      },
      {
        urlPattern: /\/_next\/static\/.*/i,
        handler: "CacheFirst",
        options: {
          cacheName: "mythfood-merchant-static",
          expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
        },
      },
      {
        urlPattern: /\.(?:png|jpe?g|webp|avif|svg|gif|ico)(?:\?.*)?$/i,
        handler: "StaleWhileRevalidate",
        options: {
          cacheName: "mythfood-merchant-images",
          expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 7 },
          cacheableResponse: { statuses: [0, 200] },
        },
      },
      {
        urlPattern:
          /^https?:\/\/[^/]+\/(?!_next\/|sw\.js|workbox-|fallback-|swe-worker-|manifest\.webmanifest|icons\/|apple-touch-icon)/i,
        handler: "NetworkFirst",
        options: {
          cacheName: "mythfood-merchant-pages",
          networkTimeoutSeconds: 4,
          expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 7 },
        },
      },
    ],
  },
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    "@mythfood/api-client",
    "@mythfood/frontend-shared",
    "maplibre-gl",
  ],
  experimental: {
    externalDir: true,
  },
};

module.exports = withPWA(nextConfig);
