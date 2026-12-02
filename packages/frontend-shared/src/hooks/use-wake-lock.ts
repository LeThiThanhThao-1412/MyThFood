"use client";

import { useEffect, useRef, useState } from "react";

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener?: (type: "release", listener: () => void) => void;
}

type NavigatorWithWakeLock = Navigator & {
  wakeLock?: {
    request: (type: "screen") => Promise<WakeLockSentinelLike>;
  };
};

/**
 * useWakeLock — giữ màn hình luôn sáng khi tài xế đang giao hàng.
 *
 * Vì sao cần: trên iOS/Android, khi màn hình tắt hoặc trình duyệt bị đẩy xuống
 * nền, `navigator.geolocation.watchPosition` bị tạm dừng → khách mất dấu tài xế.
 * Screen Wake Lock API (Chrome 84+, Safari 16.4+) giữ màn hình sáng khi tab còn
 * hiển thị. Hook tự xin lại khoá khi người dùng quay lại tab (hệ điều hành thu
 * hồi wake lock mỗi khi tab bị ẩn).
 *
 * Trả về:
 *  - `supported`: trình duyệt có hỗ trợ Wake Lock hay không
 *  - `active`: hiện đang thực sự giữ màn hình sáng
 */
export function useWakeLock(enabled: boolean) {
  const [active, setActive] = useState(false);
  const [supported, setSupported] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    setSupported(
      typeof navigator !== "undefined" &&
        Boolean((navigator as NavigatorWithWakeLock).wakeLock),
    );
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const wakeLock =
      typeof navigator !== "undefined"
        ? (navigator as NavigatorWithWakeLock).wakeLock
        : undefined;
    if (!wakeLock) return;

    let cancelled = false;

    const request = async () => {
      if (cancelled || sentinelRef.current) return;
      // Xin khoá khi tab đang ẩn sẽ bị từ chối ngay -> chờ tab hiện lại.
      if (document.visibilityState !== "visible") return;
      try {
        const sentinel = await wakeLock.request("screen");
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        setActive(true);
        // Hệ điều hành thu hồi khoá (ẩn tab, pin yếu...) -> đánh dấu lại
        sentinel.addEventListener?.("release", () => {
          sentinelRef.current = null;
          setActive(false);
        });
      } catch {
        // Bị từ chối (pin yếu / tiết kiệm pin / quyền bị chặn)
        setActive(false);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void request();
    };

    void request();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      setActive(false);
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, [enabled]);

  return { supported, active };
}
