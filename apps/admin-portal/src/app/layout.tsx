import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@mythfood/frontend-shared";

const inter = Inter({ subsets: ["latin", "vietnamese"] });

export const metadata: Metadata = {
  title: "MyThFood Admin Portal",
  description: "Admin Portal",
  applicationName: "MyThFood Admin",
  // PWA: manifest sinh từ src/app/manifest.ts
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "MF Admin",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#1a1a2e",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi">
      <body className={`${inter.className} w-full max-w-full overflow-x-clip`}>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
