import type { MetadataRoute } from "next";

/** Web App Manifest cho admin-portal — Next serve tại /manifest.webmanifest */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MyThFood Admin Portal",
    short_name: "MF Admin",
    description: "Bảng điều khiển quản trị nền tảng MyThFood",
    lang: "vi",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f0f2f5",
    theme_color: "#1a1a2e",
    categories: ["business", "productivity"],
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
