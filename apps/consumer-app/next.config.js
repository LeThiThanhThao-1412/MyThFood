const withPWAInit = require("@ducanh2912/next-pwa").default;

const isDev = process.env.NODE_ENV === "development";

/**
 * Cấu hình PWA cho consumer-app.
 * Nguyên tắc cache: "bảo thủ" — chỉ cache app shell + asset tĩnh + ảnh.
 * KHÔNG cache API/đơn hàng/giá và KHÔNG cache WebSocket/realtime
 * để người dùng không bao giờ thấy dữ liệu cũ.
 */
const withPWA = withPWAInit({
  dest: "public",
  // Chỉ bật service worker ở production để tránh cache gây khó debug khi dev
  disable: isDev,
  register: true,
  // Cache RSC payload khi điều hướng bằng next/link -> điều hướng offline mượt hơn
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
        // Kong API Gateway: mọi request /api/v1/* luôn đi thẳng ra network
        urlPattern: /\/api\/v1\//i,
        handler: "NetworkOnly",
      },
      {
        // Socket.io (đơn hàng realtime), tracking GPS (driver), chat
        urlPattern: /\/socket\.io\/|\/tracking\/|\/chat\//i,
        handler: "NetworkOnly",
      },
      {
        // JS/CSS/font đã được Next fingerprinted -> an toàn để cache dài hạn
        urlPattern: /\/_next\/static\/.*/i,
        handler: "CacheFirst",
        options: {
          cacheName: "mythfood-static",
          expiration: {
            maxEntries: 300,
            maxAgeSeconds: 60 * 60 * 24 * 30, // 30 ngày
          },
        },
      },
      {
        // Ảnh món ăn / nhà hàng / logo merchant
        urlPattern: /\.(?:png|jpe?g|webp|avif|svg|gif|ico)(?:\?.*)?$/i,
        handler: "StaleWhileRevalidate",
        options: {
          cacheName: "mythfood-images",
          expiration: {
            maxEntries: 150,
            maxAgeSeconds: 60 * 60 * 24 * 7, // 7 ngày
          },
          cacheableResponse: { statuses: [0, 200] },
        },
      },
      {
        // Điều hướng trang (HTML + RSC payload): ưu tiên mạng, timeout 4s
        // Mất mạng hoàn toàn -> Workbox fallback sang trang /~offline
        urlPattern:
          /^https?:\/\/[^/]+\/(?!_next\/|sw\.js|workbox-|fallback-|swe-worker-|manifest\.webmanifest|icons\/|apple-touch-icon)/i,
        handler: "NetworkFirst",
        options: {
          cacheName: "mythfood-pages",
          networkTimeoutSeconds: 4,
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 60 * 60 * 24 * 7, // 7 ngày
          },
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
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.jsdelivr.net",
      },
      {
        protocol: "https",
        hostname: "cdnjs.cloudflare.com",
      },
      {
        protocol: "https",
        hostname: "*.stripe.com",
      },
    ],
  },
};

module.exports = withPWA(nextConfig);
