const withPWAInit = require("@ducanh2912/next-pwa").default;

const isDev = process.env.NODE_ENV === "development";

/**
 * PWA cho driver-app — cache "bảo thủ": chỉ app shell + asset tĩnh + ảnh.
 * KHÔNG cache API, GPS tracking, socket hay chat (tài xế phải thấy dữ liệu tươi).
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
        // Kong API Gateway
        urlPattern: /\/api\/v1\//i,
        handler: "NetworkOnly",
      },
      {
        // Socket.io, GPS tracking namespace, chat
        urlPattern: /\/socket\.io\/|\/tracking\/|\/chat\//i,
        handler: "NetworkOnly",
      },
      {
        urlPattern: /\/_next\/static\/.*/i,
        handler: "CacheFirst",
        options: {
          cacheName: "mythfood-driver-static",
          expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
        },
      },
      {
        // Ảnh + tile bản đồ (MapTiler) — đọc nhanh, tự làm mới
        urlPattern: /\.(?:png|jpe?g|webp|avif|svg|gif|ico)(?:\?.*)?$/i,
        handler: "StaleWhileRevalidate",
        options: {
          cacheName: "mythfood-driver-images",
          expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 7 },
          cacheableResponse: { statuses: [0, 200] },
        },
      },
      {
        urlPattern:
          /^https?:\/\/[^/]+\/(?!_next\/|sw\.js|workbox-|fallback-|swe-worker-|manifest\.webmanifest|icons\/|apple-touch-icon)/i,
        handler: "NetworkFirst",
        options: {
          cacheName: "mythfood-driver-pages",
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
