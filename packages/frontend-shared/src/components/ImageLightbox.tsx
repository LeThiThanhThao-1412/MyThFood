"use client";

import { useEffect } from "react";

export interface ImageLightboxItem {
  url: string;
  /** Nhãn hiển thị dưới ảnh (nguồn ảnh, thời điểm chụp...). */
  label?: string;
}

export interface ImageLightboxProps {
  item: ImageLightboxItem | null;
  onClose: () => void;
}

/**
 * Xem ảnh bằng chứng ở kích thước gần như gốc.
 *
 * Ảnh giao hàng / ảnh khiếu nại trước đây chỉ hiện dạng thumbnail 64–112px
 * nên khách và admin không đọc được chi tiết món ăn, biên nhận, niêm phong…
 * Component này phủ toàn màn hình với `z-[300]` (trên cả drawer `z-50` và
 * modal `z-[200]`), giữ nguyên tỉ lệ ảnh bằng `object-contain` và đóng bằng
 * Esc, nút ✕ hoặc bấm ra nền.
 */
export default function ImageLightbox({ item, onClose }: ImageLightboxProps) {
  useEffect(() => {
    if (!item) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, onClose]);

  if (!item) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.label || "Xem ảnh bằng chứng"}
      onClick={onClose}
      className="fixed inset-0 z-[300] flex flex-col items-center justify-center gap-3 overflow-y-auto bg-black/85 p-4"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Đóng"
        className="fixed right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-lg text-white transition hover:bg-white/25"
      >
        ✕
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={item.url}
        alt={item.label || "Ảnh bằng chứng"}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[80vh] max-w-full rounded-xl object-contain shadow-2xl"
      />
      {item.label && (
        <p className="max-w-full break-all text-center text-xs text-white/85">
          {item.label}
        </p>
      )}
      <p className="text-[11px] text-white/55">
        Bấm ra ngoài hoặc nhấn Esc để đóng
      </p>
    </div>
  );
}
