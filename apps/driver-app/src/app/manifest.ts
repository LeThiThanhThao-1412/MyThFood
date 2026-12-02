import type { MetadataRoute } from "next";

/** Web App Manifest cho driver-app — Next serve tại /manifest.webmanifest */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MyThFood Driver - Tài xế giao hàng",
    short_name: "MF Driver",
    description:
      "Nhận đơn, giao hàng và theo dõi thu nhập trên MyThFood Driver",
    lang: "vi",
    dir: "ltr",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#1b62d6",
    categories: ["food", "business", "navigation"],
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
