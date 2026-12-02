import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ngoại tuyến - MyThFood Merchant",
  description: "Bạn đang ngoại tuyến",
};

/**
 * Trang fallback khi mất mạng hoàn toàn (được @ducanh2912/next-pwa precache).
 * Phải là trang tĩnh, không gọi API, để luôn mở được offline.
 */
export default function OfflinePage() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 bg-white px-6 text-center">
      <div className="text-6xl">📡</div>
      <h1 className="text-xl font-bold text-[#1a1a2e]">Bạn đang ngoại tuyến</h1>
      <p className="max-w-sm text-sm text-gray-500">
        Cần kết nối mạng để tải đơn hàng và thực đơn. Vui lòng kiểm tra Wi-Fi
        rồi thử lại.
      </p>
      <a
        href="/dashboard"
        className="mt-2 inline-flex items-center justify-center rounded-full bg-[#1e9e5c] px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-[#1e9e5c]/30 transition hover:bg-[#18834d]"
      >
        Thử lại
      </a>
    </main>
  );
}
