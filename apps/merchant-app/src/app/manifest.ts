import type { MetadataRoute } from "next";

/** Web App Manifest cho merchant-app — Next serve tại /manifest.webmanifest */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MyThFood Merchant - Quản lý quán",
    short_name: "MF Merchant",
    description:
      "Quản lý đơn hàng, thực đơn và doanh thu nhà hàng trên MyThFood",
    lang: "vi",
    dir: "ltr",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#ffffff",
    theme_color: "#1e9e5c",
    categories: ["food", "business"],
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
