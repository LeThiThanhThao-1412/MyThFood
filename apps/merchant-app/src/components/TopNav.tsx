"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuthStore, NotificationBell } from "@mythfood/frontend-shared";
import { useMerchantSocket } from "./SocketProvider";

const NAV_ITEMS = [
  { href: "/dashboard", icon: "📊", label: "Tổng quan" },
  { href: "/orders", icon: "📦", label: "Đơn hàng" },
  { href: "/menu", icon: "📋", label: "Menu" },
  { href: "/flash-sales", icon: "🔥", label: "Flash Sale" },
  { href: "/price-history", icon: "📉", label: "Biến động giá" },
  { href: "/promotions", icon: "🏷️", label: "Khuyến mãi" },
  { href: "/reviews", icon: "⭐", label: "Đánh giá" },
  { href: "/complaints", icon: "🛡️", label: "Khiếu nại" },
  { href: "/wallet", icon: "💰", label: "Ví" },
  { href: "/settings", icon: "⚙️", label: "Cài đặt" },
  { href: "/profile", icon: "👤", label: "Hồ sơ" },
];

export default function TopNav({
  merchantName,
  isOpen,
}: {
  merchantName?: string;
  isOpen?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { clearAuth, user } = useAuthStore();
  const { newOrderCount } = useMerchantSocket();

  return (
    <header className="sticky top-0 z-50 w-full max-w-full bg-[#1a1a2e] text-white shadow-md">
      {/* w-full + max-w-full: nền tối phải phủ kín 100% viewport, không lộ dải
          trắng dọc mép phải. Padding/gap thu gọn dưới sm để hàng icon không bị
          nhồi sát mép màn hình 360px. */}
      <div className="w-full max-w-[1600px] mx-auto px-2.5 sm:px-6 h-16 flex items-center justify-between gap-1.5 sm:gap-3">
        <Link
          href="/dashboard"
          className="text-lg sm:text-xl font-extrabold shrink-0"
        >
          MyTh<span className="text-[#ff6b35]">Food</span>
        </Link>

        {/* min-w-0 + flex-1: bắt buộc để overflow-x-auto hoạt động,
            nếu không nav sẽ đẩy header rộng hơn viewport trên mobile. */}
        <nav className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto hide-scrollbar">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/orders"
                ? pathname.startsWith("/orders")
                : pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition ${
                  active
                    ? "bg-[#ff6b35] text-white"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <span>{item.icon}</span>
                <span className="hidden sm:inline">{item.label}</span>
                {item.href === "/orders" && newOrderCount > 0 && (
                  <span className="bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                    {newOrderCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {merchantName && (
            <span className="hidden md:block text-sm text-white/70 truncate max-w-[140px]">
              {merchantName}
            </span>
          )}
          {isOpen !== undefined && (
            <span
              className={`hidden sm:inline text-xs px-2 py-0.5 rounded-full ${isOpen === false ? "bg-red-500/20 text-red-300" : "bg-green-500/20 text-green-300"}`}
            >
              {isOpen === false ? "🔴 Tạm đóng" : "🟢 Mở cửa"}
            </span>
          )}
          <NotificationBell userId={user?.id} />
          <button
            onClick={() => {
              clearAuth();
              router.push("/");
            }}
            title="Đăng xuất"
            aria-label="Đăng xuất"
            className="text-xs text-white/70 hover:text-white bg-white/10 hover:bg-white/20 px-2 sm:px-3 py-1.5 rounded-lg transition whitespace-nowrap"
          >
            <span className="sm:hidden">⎋</span>
            <span className="hidden sm:inline">Đăng xuất</span>
          </button>
        </div>
      </div>
    </header>
  );
}
