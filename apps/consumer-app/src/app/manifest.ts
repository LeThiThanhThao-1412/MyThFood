import type { MetadataRoute } from "next";

/**
 * Web App Manifest — Next.js tự serve tại /manifest.webmanifest
 * Bắt buộc để trình duyệt cho phép "Cài vào màn hình chính".
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MyThFood - Đặt món giao nhanh",
    short_name: "MyThFood",
    description: "Nền tảng giao đồ ăn hàng đầu Việt Nam",
    lang: "vi",
    dir: "ltr",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ff6b35",
    categories: ["food", "shopping"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
