"use client";

import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_STORAGE_KEY = "mythfood-install-prompt-dismissed-at";
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 ngày

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
    true;
  const displayModeStandalone =
    window.matchMedia?.("(display-mode: standalone)").matches === true;
  return displayModeStandalone || iosStandalone;
}

function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isIosDevice =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Các trình duyệt khác trên iOS (Chrome/Firefox/Edge...) không hỗ trợ cài PWA
  const isThirdPartyIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return isIosDevice && !isThirdPartyIosBrowser;
}

function wasRecentlyDismissed(): boolean {
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    return Date.now() - Number(raw) < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

/** Bảng màu theo từng app — Tailwind cần class tĩnh nên khai báo sẵn. */
const ACCENTS = {
  orange: {
    border: "border-[#ff6b35]/20",
    badge: "bg-[#ff6b35]",
    button: "bg-[#ff6b35] hover:bg-[#e55a2b]",
    note: "bg-orange-50 text-[#b3491f]",
  },
  blue: {
    border: "border-[#1b62d6]/20",
    badge: "bg-[#1b62d6]",
    button: "bg-[#1b62d6] hover:bg-[#164fb0]",
    note: "bg-blue-50 text-[#164fb0]",
  },
  green: {
    border: "border-[#1e9e5c]/20",
    badge: "bg-[#1e9e5c]",
    button: "bg-[#1e9e5c] hover:bg-[#18834d]",
    note: "bg-emerald-50 text-[#156c40]",
  },
} as const;

/**
 * Banner mời "Cài app" cho PWA (dùng chung cho consumer/driver/merchant app).
 *  - Chrome/Edge/Android: dùng sự kiện `beforeinstallprompt` để gọi hộp thoại cài.
 *  - iOS Safari: không có sự kiện -> hiển thị hướng dẫn Chia sẻ → Thêm vào MH chính.
 *  - Ẩn khi app đã chạy dạng standalone hoặc người dùng đã bấm "Để sau" (7 ngày).
 */
export default function InstallPrompt({
  appName = "MyThFood",
  accent = "orange",
  icon = "🍲",
  description = "Mở nhanh như app, đặt món chỉ trong vài giây.",
}: {
  appName?: string;
  /** Màu chủ đạo theo từng app: orange (consumer), blue (driver), green (merchant). */
  accent?: keyof typeof ACCENTS;
  icon?: string;
  description?: string;
}) {
  const theme = ACCENTS[accent];
  const [promptEvent, setPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  useEffect(() => {
    if (isStandaloneMode() || wasRecentlyDismissed()) return;

    // Xin quyền lưu trữ bền vững: giảm nguy cơ trình duyệt xoá token đăng nhập
    // (localStorage của zustand persist) khi máy hết dung lượng.
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }

    if (isIosSafari()) {
      setIosGuideOpen(true);
      setVisible(true);
      return;
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
      setVisible(true);
    };
    const handleInstalled = () => {
      setVisible(false);
      setPromptEvent(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  const dismiss = () => {
    setVisible(false);
    setIosGuideOpen(false);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // Trình duyệt chặn localStorage (chế độ riêng tư) -> bỏ qua
    }
  };

  const install = async () => {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice.catch(() => null);
    if (choice?.outcome === "accepted") {
      setVisible(false);
    } else {
      dismiss();
    }
    setPromptEvent(null);
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-x-0 bottom-[calc(5.5rem_+_env(safe-area-inset-bottom))] lg:bottom-4 z-[120] flex justify-center px-3 no-underline">
      <div
        className={`w-full max-w-md rounded-2xl border ${theme.border} bg-white p-3 shadow-2xl`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${theme.badge} text-lg text-white`}
          >
            {icon}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[#1a1a2e]">
              Cài {appName} vào màn hình chính
            </p>
            <p className="mt-0.5 text-xs text-gray-500">{description}</p>
            {iosGuideOpen ? (
              <div className="mt-2">
                <p
                  className={`rounded-lg px-2.5 py-2 text-xs leading-5 ${theme.note}`}
                >
                  Trên Safari: nhấn nút{" "}
                  <span className="font-semibold">Chia sẻ</span> (ô vuông có mũi
                  tên ⬆) → chọn{" "}
                  <span className="font-semibold">
                    &ldquo;Thêm vào MH chính&rdquo;
                  </span>
                  .
                </p>
                <button
                  type="button"
                  onClick={dismiss}
                  className={`mt-2 rounded-full ${theme.button} px-4 py-1.5 text-xs font-semibold text-white transition`}
                >
                  Đã hiểu
                </button>
              </div>
            ) : (
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={install}
                  className={`rounded-full ${theme.button} px-4 py-1.5 text-xs font-semibold text-white transition`}
                >
                  Cài đặt app
                </button>
                <button
                  type="button"
                  onClick={dismiss}
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-gray-500 transition hover:bg-gray-100"
                >
                  Để sau
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
