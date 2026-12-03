import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@mythfood/frontend-shared";
import DriverLocationTracker from "@/components/DriverLocationTracker";
import GpsSimulatorPanel from "@/components/GpsSimulatorPanel";

const inter = Inter({ subsets: ["latin", "vietnamese"] });

export const metadata: Metadata = {
  title: "MyThFood Driver",
  description: "Driver App",
  applicationName: "MyThFood Driver",
  // PWA: manifest sinh từ src/app/manifest.ts
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "MF Driver",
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
  themeColor: "#1b62d6",
  width: "device-width",
  initialScale: 1,
  // Cho phép tràn vào vùng tai thỏ / safe-area của điện thoại
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi">
      <body className={`${inter.className} w-full max-w-full overflow-x-clip`}>
        <AuthProvider>
          <DriverLocationTracker />
          {children}
          <GpsSimulatorPanel />
        </AuthProvider>
      </body>
    </html>
  );
}
