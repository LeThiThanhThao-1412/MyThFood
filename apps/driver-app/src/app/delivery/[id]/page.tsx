"use client";

// ============================================================================
// Màn hình giao hàng của tài xế — 4 bước:
//   Nhận đơn → Đã đến quán → Đã nhận món → Giao hàng thành công
// Bản đồ tự cập nhật tuyến (tài xế→quán, rồi quán→khách) và mỗi bước đều
// gửi thông báo tới khách hàng.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  useAuthStore,
  ChatDrawer,
  useChatUnread,
  ImageLightbox,
} from "@mythfood/frontend-shared";
import {
  dispatchApi,
  chatApi,
  uploadApi,
  type DriverRoute,
  type DriverRouteLeg,
} from "@mythfood/api-client";
import { useDeliveryTrip } from "@/hooks/use-delivery-trip";
import DeliveryProofDialog from "@/components/DeliveryProofDialog";
import {
  STAGE_ORDER,
  fetchRouteThrough,
  formatKm,
  googleMapsDirections,
  toNum,
} from "@/lib/delivery-flow";
import { isCashOrder } from "@/lib/order-money";

type MapMarker = {
  latitude: number;
  longitude: number;
  emoji: string;
  label: string;
  address?: string;
};

/** Dẫn đường Google Maps qua toàn bộ các chặng còn lại (origin + waypoints). */
function googleMapsBatchDirections(
  origin: { latitude: number; longitude: number } | null,
  legs: DriverRouteLeg[],
): string | null {
  if (legs.length === 0) return null;
  const coords = legs.map((leg) => `${leg.latitude},${leg.longitude}`);
  const destination = coords[coords.length - 1];
  if (!destination) return null;

  const params = new URLSearchParams({
    api: "1",
    destination,
    travelmode: "driving",
  });
  if (origin) params.set("origin", `${origin.latitude},${origin.longitude}`);
  const waypoints = coords.slice(0, -1);
  if (waypoints.length > 0) params.set("waypoints", waypoints.join("|"));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

const TripMap = dynamic(
  () => import("@mythfood/frontend-shared/components/MapView"),
  {
    ssr: false,
    loading: () => (
      <div className="h-[300px] w-full animate-pulse bg-gray-100" />
    ),
  },
);

export default function DeliveryPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { isAuthenticated, user } = useAuthStore();
  const trip = useDeliveryTrip(id);

  const [chatOpen, setChatOpen] = useState(false);
  const [chatConversationId, setChatConversationId] = useState<string | null>(
    null,
  );
  const [driverRoute, setDriverRoute] = useState<DriverRoute | null>(null);
  const [batchRoute, setBatchRoute] = useState<{
    points: [number, number][];
    distanceKm: number;
    durationMin: number;
  } | null>(null);

  const openChatWithCustomer = async () => {
    const o = trip.order;
    if (!o || !user?.id || !trip.customerInfo?.userId) return;
    try {
      const res: any = await chatApi.getOrCreateConversation({
        orderId: o.id,
        consumerUserId: trip.customerInfo.userId,
        driverUserId: user.id,
      });
      const conv = res?.data || res;
      if (conv?.id) {
        setChatConversationId(conv.id);
        setChatOpen(true);
      }
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!isAuthenticated) router.push("/login");
  }, [isAuthenticated, router]);

  const {
    order,
    dispatch,
    merchant,
    customerInfo,
    distanceToRestaurantKm,
    distanceToRestaurantMin,
    loading,
    busy,
    error,
    message,
    stage,
    stageMeta,
    restaurant,
    customer,
    driverLocation,
    route,
    mapMarkers,
    driverEarning,
    advance,
    reload,
    setError,
    simulating,
    startSimulation,
    stopSimulation,
  } = trip;
  const routeLegs = driverRoute?.legs ?? [];
  // Chỉ coi là lộ trình gộp khi có >= 2 đơn; 1 đơn vẫn dùng map theo bước.
  const hasBatchRoute =
    (driverRoute?.stops.length ?? 0) > 1 && routeLegs.length > 1;

  /** Chặng kế tiếp chưa hoàn thành theo lộ trình tối ưu (có thể là đơn khác). */
  const nextLeg = useMemo(() => {
    if (!hasBatchRoute || !driverRoute) return null;
    return (
      routeLegs.find((leg) => {
        const stop = driverRoute.stops.find(
          (item) => item.orderId === leg.orderId,
        );
        if (!stop) return true;
        return leg.type === "PICKUP" ? !stop.pickupDone : !stop.deliveryDone;
      }) ?? null
    );
  }, [hasBatchRoute, driverRoute, routeLegs]);

  // Giữ vị trí mới nhất để effect vẽ polyline không phải gọi OSRM lại mỗi
  // lần GPS nhích một chút (chỉ vẽ lại khi danh sách chặng thay đổi).
  const driverLocationRef = useRef(driverLocation);
  driverLocationRef.current = driverLocation;
  const hasDriverLocation = driverLocation != null;

  /** Marker cho toàn bộ chặng còn lại (quán + khách của mọi đơn). */
  const batchMarkers = useMemo<MapMarker[]>(() => {
    if (!hasBatchRoute) return [];
    const markers: MapMarker[] = [];
    if (driverLocation) {
      markers.push({
        ...driverLocation,
        emoji: "🛵",
        label: "🛵 Vị trí của bạn",
      });
    }
    for (const leg of routeLegs) {
      markers.push({
        latitude: leg.latitude,
        longitude: leg.longitude,
        emoji: leg.type === "PICKUP" ? "🏪" : "🏠",
        label: `${leg.sequence}. ${
          leg.type === "PICKUP" ? "Lấy món" : "Giao hàng"
        } · Đơn #${leg.orderId.slice(0, 8)}`,
      });
    }
    return markers;
  }, [hasBatchRoute, routeLegs, driverLocation]);

  const batchLegsSignature = routeLegs
    .map(
      (leg) =>
        `${leg.sequence}:${leg.type}:${leg.orderId}:${leg.latitude.toFixed(5)},${leg.longitude.toFixed(5)}`,
    )
    .join("|");

  // Vẽ polyline nối toàn bộ chặng theo đúng thứ tự tối ưu.
  useEffect(() => {
    if (!hasBatchRoute) {
      setBatchRoute(null);
      return;
    }
    let cancelled = false;
    const firstLeg = routeLegs[0]!;
    const origin = driverLocationRef.current ?? {
      latitude: firstLeg.latitude,
      longitude: firstLeg.longitude,
    };

    // Gộp các điểm liên tiếp trùng toạ độ để URL OSRM gọn và hợp lệ.
    const waypoints = [
      origin,
      ...routeLegs.map((leg) => ({
        latitude: leg.latitude,
        longitude: leg.longitude,
      })),
    ].filter((point, index, all) => {
      if (index === 0) return true;
      const previous = all[index - 1]!;
      return (
        point.latitude !== previous.latitude ||
        point.longitude !== previous.longitude
      );
    });

    if (waypoints.length < 2) {
      setBatchRoute(null);
      return;
    }

    // Một request OSRM cho cả chuỗi điểm thay vì từng chặng riêng lẻ.
    fetchRouteThrough(waypoints)
      .then((info) => {
        if (cancelled) return;
        setBatchRoute({
          points: info.points,
          distanceKm: info.distanceKm,
          durationMin: info.durationMin,
        });
      })
      .catch(() => {
        if (!cancelled) setBatchRoute(null);
      });

    return () => {
      cancelled = true;
    };
  }, [hasBatchRoute, batchLegsSignature, hasDriverLocation]);

  // Lộ trình gộp đơn (SAVER stacking) — tự cập nhật mỗi 15s.
  useEffect(() => {
    const idDispatch = dispatch?.id;
    if (!idDispatch) {
      setDriverRoute(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res: any = await dispatchApi.getRoute(idDispatch);
        const data = res?.data ?? res;
        if (!cancelled && Array.isArray(data?.stops)) setDriverRoute(data);
      } catch {
        /* non-fatal */
      }
    };
    load();
    const timer = setInterval(load, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [dispatch?.id, dispatch?.status]);

  // Tự xác định (hoặc tạo) hội thoại với khách ngay khi có thông tin, để đếm
  // tin nhắn chưa đọc trên icon 💬 ngay cả khi tài xế chưa mở khung chat.
  useEffect(() => {
    if (!order || !user?.id || !customerInfo?.userId) return;
    const terminal =
      order.status === "DELIVERED" ||
      order.status === "CANCELLED" ||
      order.status === "REJECTED" ||
      order.status === "CANCELLED_NO_DRIVER" ||
      order.status === "DELIVERY_FAILED";
    if (terminal) return;

    const orderId = order.id;
    const consumerUserId = customerInfo.userId;
    const driverUserId = user.id;

    let cancelled = false;
    (async () => {
      try {
        const res: any = await chatApi.getOrCreateConversation({
          orderId,
          consumerUserId,
          driverUserId,
        });
        const conv = res?.data || res;
        if (conv?.id && !cancelled) setChatConversationId(conv.id);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [order?.id, user?.id, customerInfo?.userId]);

  const chatUnread = useChatUnread(chatConversationId, user?.id, chatOpen);

  // Case 7 & 8: hủy đơn sau khi nhận / báo giao hàng thất bại.
  const [cancelOpen, setCancelOpen] = useState(false);
  const [failOpen, setFailOpen] = useState(false);
  const [failReason, setFailReason] = useState("");
  const [faultParty, setFaultParty] = useState<"DRIVER" | "CUSTOMER" | "">("");
  const [failPhotoUrl, setFailPhotoUrl] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);

  // Bằng chứng giao hàng: hộp thoại bắt buộc chụp ảnh món ăn lúc giao cho khách
  // trước khi xác nhận giao thành công (để đối chiếu khi khách khiếu nại).
  const [proofOpen, setProofOpen] = useState(false);
  /** URL ảnh xác nhận giao hàng đang được xem lớn (sau khi đã giao thành công). */
  const [proofZoomUrl, setProofZoomUrl] = useState("");

  async function doCancel(reason: string) {
    if (!dispatch?.id) return;
    try {
      await dispatchApi.driverCancel(dispatch.id, { reason });
      router.push("/dashboard");
    } catch (err: any) {
      setError(err?.message || "Không thể hủy đơn");
    }
  }

  async function uploadFailPhoto(e: any) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoUploading(true);
    try {
      const res: any = await uploadApi.uploadImage(file, "delivery-failure");
      setFailPhotoUrl(res?.data?.url || res?.url || "");
    } catch (err: any) {
      setError(err?.message || "Không thể tải ảnh bằng chứng");
    } finally {
      setPhotoUploading(false);
    }
  }

  async function doFail() {
    if (!dispatch?.id || !failReason || !faultParty) return;
    if (faultParty === "CUSTOMER" && !failPhotoUrl) {
      setError("Vui lòng tải ảnh bằng chứng khi báo lỗi khách");
      return;
    }
    try {
      await dispatchApi.deliveryFailed(dispatch.id, {
        reason: failReason,
        faultParty: faultParty as "DRIVER" | "CUSTOMER",
        photoUrl: failPhotoUrl || undefined,
      });
      router.push("/dashboard");
    } catch (err: any) {
      setError(err?.message || "Không thể báo giao thất bại");
    }
  }

  /** Mở hộp thoại chụp ảnh xác nhận giao hàng. */
  function openProofDialog() {
    setError("");
    setProofOpen(true);
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f0f2f5]">
        <div className="animate-spin w-10 h-10 border-4 border-[#ff6b35] border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f0f2f5] px-4">
        <div className="text-center bg-white rounded-2xl shadow-sm p-8 max-w-md">
          <p className="text-5xl mb-4">🔍</p>
          <p className="text-xl font-bold text-[#1a1a2e]">
            Không tìm thấy đơn hàng
          </p>
          <Link
            href="/dashboard"
            className="mt-4 inline-block bg-[#ff6b35] text-white px-6 py-2.5 rounded-xl font-semibold hover:bg-orange-600 transition"
          >
            ← Về trang chủ
          </Link>
        </div>
      </div>
    );
  }

  // ─── Đã giao xong: màn hình thu nhập ─────────────────────────
  if (stage === "DELIVERED") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f0f2f5] px-4">
        <div className="w-full max-w-md">
          <div className="text-center bg-white rounded-2xl shadow-sm p-8">
            <p className="text-6xl mb-4">🎉</p>
            <p className="text-xl font-bold text-[#1a1a2e] mb-1">
              Đã giao món thành công!
            </p>
            <p className="text-gray-500 text-sm mb-2">
              Đơn #{order.id?.slice(0, 8)} · đã thông báo cho khách hàng
            </p>
            <p className="text-[#ff6b35] font-bold text-lg mb-6">
              {toNum(order.totalAmount).toLocaleString("vi-VN")}₫
            </p>

            <div className="bg-[#f8fafb] rounded-2xl p-5 mb-4 text-left text-sm">
              <p className="font-bold text-[#1a1a2e] mb-3 text-center">
                💰 Thu nhập của bạn
              </p>
              <div className="flex justify-between items-center bg-blue-50 rounded-xl p-3">
                <div>
                  <p className="font-semibold text-blue-700">
                    🛵 Phí ship nhận được
                  </p>
                  <p className="text-xs text-blue-600">80% phí giao hàng</p>
                </div>
                <span className="font-bold text-blue-700 text-lg">
                  +{driverEarning.toLocaleString("vi-VN")}₫
                </span>
              </div>
            </div>

            <p className="text-xs text-gray-400 mb-4">
              {isCashOrder(order)
                ? "💵 COD: Phần tiền món đã được tự động trừ khỏi ví để chuyển cho nhà hàng & nền tảng."
                : "Tiền đã được cộng vào ví thu nhập của bạn."}
            </p>

            {order.deliveryProofPhotoUrl && (
              <div className="bg-white border border-gray-100 rounded-2xl p-4 mb-4 text-left">
                <p className="text-xs font-semibold text-gray-500 uppercase mb-2">
                  📷 Ảnh xác nhận giao hàng
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setProofZoomUrl(order.deliveryProofPhotoUrl || "")
                  }
                  title="Bấm để xem lớn"
                  className="block w-full overflow-hidden rounded-xl border border-gray-200 bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b35]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={order.deliveryProofPhotoUrl}
                    alt="Ảnh xác nhận giao hàng"
                    className="mx-auto w-full max-h-[26rem] object-contain transition hover:opacity-95"
                  />
                </button>
                <p className="text-[11px] text-gray-400 mt-2">
                  Ảnh món ăn lúc giao cho khách đã được lưu làm bằng chứng. Bấm
                  vào ảnh để xem kích thước lớn.
                </p>
              </div>
            )}

            <div className="space-y-3">
              <Link
                href="/wallet"
                className="block w-full bg-[#ff6b35] text-white py-3.5 rounded-xl font-semibold hover:bg-orange-600 transition"
              >
                💰 Xem ví thu nhập →
              </Link>
              <Link
                href="/dashboard"
                className="block w-full bg-gray-100 text-gray-700 py-3.5 rounded-xl font-semibold hover:bg-gray-200 transition"
              >
                ← Về trang chủ
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ─── Đang trong chuyến ───────────────────────────────────────
  const stageIndex = STAGE_ORDER.indexOf(stage);
  const target = stageMeta.target === "CUSTOMER" ? customer : restaurant;
  const isCod = isCashOrder(order);
  const steps = [
    { icon: "📥", label: "Nhận đơn" },
    { icon: "📍", label: "Đã đến quán" },
    { icon: "📦", label: "Đã nhận món" },
    { icon: "✅", label: "Giao thành công" },
  ];

  return (
    <div className="min-h-screen w-full max-w-[1400px] mx-auto pb-driver-cta lg:pb-28 overflow-x-clip bg-[#f0f2f5]">
      <header className="w-full bg-[#1a1a2e] px-3 sm:px-6 py-3 sm:py-4 text-white sticky top-0 z-[60]">
        <div className="w-full max-w-5xl mx-auto flex items-center justify-between gap-2">
          <Link href="/dashboard" className="text-white/60 text-lg">
            ←
          </Link>
          <h1 className="text-lg font-bold">🚚 Giao hàng</h1>
          <button
            onClick={() => reload()}
            className="text-white/60 text-lg"
            title="Làm mới"
          >
            🔄
          </button>
        </div>
      </header>

      <main className="w-full max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4 min-w-0">
        {/* Trạng thái hiện tại */}
        <div className="bg-gradient-to-br from-[#1a1a2e] to-[#2d2d44] rounded-2xl p-5 text-white">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-white/60">
                Đơn #{order.id?.slice(0, 8)}
              </p>
              <p className="text-xl font-bold mt-0.5">
                {stageMeta.icon} {stageMeta.label}
              </p>
            </div>
            <span className="text-[#ff9f6b] font-bold text-lg">
              {toNum(order.totalAmount).toLocaleString("vi-VN")}₫
            </span>
          </div>
          <p className="text-sm text-white/70 mt-2">{stageMeta.hint}</p>
        </div>

        {/* Tiến trình 4 bước */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <div className="flex items-start justify-between">
            {steps.map((step, i) => {
              const done = stageIndex >= i + 1;
              const current = stageIndex === i;
              return (
                <div
                  key={step.label}
                  className="flex-1 flex flex-col items-center text-center relative"
                >
                  {i < steps.length - 1 && (
                    <div
                      className={`absolute top-4 left-1/2 w-full h-0.5 ${done ? "bg-[#ff6b35]" : "bg-gray-200"}`}
                    />
                  )}
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-sm z-10 ${
                      done
                        ? "bg-[#ff6b35] text-white"
                        : "bg-gray-100 text-gray-400"
                    } ${current ? "ring-4 ring-orange-200" : ""}`}
                  >
                    {step.icon}
                  </div>
                  <span
                    className={`text-[10px] mt-1.5 leading-tight ${done || current ? "text-[#1a1a2e] font-semibold" : "text-gray-400"}`}
                  >
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bản đồ dẫn đường */}
        <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between border-b border-gray-100">
            <p className="font-bold text-[#1a1a2e] text-sm">
              {hasBatchRoute
                ? "🗺️ Lộ trình gộp đơn tối ưu"
                : stage === "DELIVERING"
                  ? "🗺️ Tuyến: vị trí tài xế → khách hàng"
                  : stageMeta.target === "CUSTOMER"
                    ? "🗺️ Tuyến: nhà hàng → khách hàng"
                    : "🗺️ Tuyến: vị trí của bạn → nhà hàng"}
            </p>
            {hasBatchRoute && batchRoute ? (
              <span className="text-xs text-gray-500">
                {formatKm(
                  driverRoute?.totalDistanceKm ?? batchRoute.distanceKm,
                )}{" "}
                · ~
                {Math.max(
                  1,
                  Math.round(
                    driverRoute?.totalDurationMin ?? batchRoute.durationMin,
                  ),
                )}{" "}
                phút · {routeLegs.length} chặng
              </span>
            ) : route ? (
              <span className="text-xs text-gray-500">
                {formatKm(route.distanceKm)} · ~{route.durationMin} phút
                {route.source === "straight" ? " (ước tính)" : ""}
              </span>
            ) : null}
          </div>
          {(hasBatchRoute ? batchMarkers.length : mapMarkers.length) > 0 ? (
            <TripMap
              locations={hasBatchRoute ? batchMarkers : mapMarkers}
              route={hasBatchRoute ? batchRoute?.points : route?.points}
              height="300px"
              zoom={14}
              className="border-0 rounded-none"
            />
          ) : (
            <p className="text-sm text-gray-400 text-center py-10">
              Chưa có toạ độ để hiển thị bản đồ
            </p>
          )}
          {hasBatchRoute ? (
            <div className="px-4 py-3 border-t border-gray-100">
              <a
                href={
                  googleMapsBatchDirections(driverLocation, routeLegs) ?? "#"
                }
                target="_blank"
                rel="noreferrer"
                className="block w-full text-center bg-gray-100 text-gray-700 py-2.5 rounded-xl text-sm font-semibold hover:bg-gray-200 transition"
              >
                🧭 Mở toàn bộ lộ trình bằng Google Maps
              </a>
            </div>
          ) : target ? (
            <div className="px-4 py-3 border-t border-gray-100">
              <a
                href={googleMapsDirections(driverLocation, target)}
                target="_blank"
                rel="noreferrer"
                className="block w-full text-center bg-gray-100 text-gray-700 py-2.5 rounded-xl text-sm font-semibold hover:bg-gray-200 transition"
              >
                🧭 Mở dẫn đường bằng Google Maps
              </a>
            </div>
          ) : null}
        </div>

        {/* Lộ trình gộp đơn SAVER — thứ tự chặng tối ưu */}
        {driverRoute && driverRoute.stops.length > 1 && (
          <div className="bg-white rounded-2xl shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="font-bold text-sm text-[#1a1a2e]">
                🧺 Lộ trình gộp đơn tối ưu ({driverRoute.stops.length}/
                {driverRoute.maxStackedOrders} đơn)
              </p>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                  SAVER
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-bold">
                  {driverRoute.source === "google"
                    ? "Google traffic"
                    : driverRoute.source === "osrm"
                      ? "Đường thực tế"
                      : "Ước tính"}
                </span>
              </div>
            </div>

            {/* Chặng kế tiếp theo lộ trình — có thể thuộc đơn khác đang gộp. */}
            {nextLeg && nextLeg.orderId !== order.id && (
              <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-orange-200 bg-orange-50 p-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-orange-600">
                    Bước tiếp theo theo lộ trình
                  </p>
                  <p className="text-sm font-semibold text-[#1a1a2e]">
                    {nextLeg.type === "PICKUP" ? "🏪 Lấy món" : "🏠 Giao hàng"}{" "}
                    · Đơn #{nextLeg.orderId.slice(0, 8)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => router.push(`/delivery/${nextLeg.orderId}`)}
                  className="shrink-0 rounded-lg bg-[#ff6b35] px-3 py-2 text-xs font-bold text-white hover:bg-orange-600 transition"
                >
                  Chuyển đơn →
                </button>
              </div>
            )}

            <div className="space-y-2">
              {routeLegs.length > 0
                ? routeLegs.map((leg) => {
                    const isCurrent = leg.orderId === order.id;
                    const isPickup = leg.type === "PICKUP";
                    return (
                      <button
                        key={`${leg.sequence}-${leg.type}-${leg.orderId}`}
                        type="button"
                        onClick={() => router.push(`/delivery/${leg.orderId}`)}
                        className={`w-full text-left flex items-center gap-3 p-3 rounded-xl border transition ${
                          isCurrent
                            ? "border-[#ff6b35] bg-orange-50"
                            : "border-gray-100 hover:border-gray-300"
                        }`}
                      >
                        <span className="w-6 h-6 rounded-full bg-[#1a1a2e] text-white text-xs flex items-center justify-center shrink-0">
                          {leg.sequence}
                        </span>
                        <span className="text-lg shrink-0">
                          {isPickup ? "🏪" : "🏠"}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold text-gray-800">
                            {isPickup ? "Lấy món" : "Giao hàng"} · Đơn #
                            {leg.orderId.slice(0, 8)}
                          </span>
                          <span className="block text-xs text-gray-400">
                            {isPickup ? "Tại nhà hàng" : "Tại khách hàng"}
                          </span>
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] text-[#ff6b35] font-bold shrink-0">
                            Đang xem
                          </span>
                        )}
                      </button>
                    );
                  })
                : driverRoute.stops.map((stop) => {
                    const isCurrent = stop.orderId === order.id;
                    const statusText = stop.deliveryDone
                      ? "✅ Đã giao"
                      : stop.pickupDone
                        ? "🛵 Đang giao"
                        : "⏳ Chưa lấy hàng";
                    return (
                      <button
                        key={stop.orderId}
                        type="button"
                        onClick={() => router.push(`/delivery/${stop.orderId}`)}
                        className={`w-full text-left flex items-center gap-3 p-3 rounded-xl border transition ${
                          isCurrent
                            ? "border-[#ff6b35] bg-orange-50"
                            : "border-gray-100 hover:border-gray-300"
                        }`}
                      >
                        <span className="w-6 h-6 rounded-full bg-[#1a1a2e] text-white text-xs flex items-center justify-center shrink-0">
                          {stop.sequence}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold text-gray-800">
                            Đơn #{stop.orderId.slice(0, 8)}
                          </span>
                          <span className="block text-xs text-gray-400">
                            {statusText}
                          </span>
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] text-[#ff6b35] font-bold shrink-0">
                            Đang xem
                          </span>
                        )}
                      </button>
                    );
                  })}
            </div>
            <p className="text-[11px] text-gray-400 mt-2">
              Thứ tự được tối ưu theo khoảng cách — có thể lấy/giao đan xen,
              nhưng luôn lấy món của một đơn trước khi giao đơn đó.
            </p>
          </div>
        )}

        {/* Điểm lấy hàng */}
        <div className="bg-white rounded-2xl shadow-sm p-4 space-y-1">
          <p className="text-xs text-gray-400 font-semibold">
            🏪 LẤY MÓN TẠI NHÀ HÀNG
          </p>
          <div className="flex items-center gap-2.5">
            {merchant?.logoUrl ? (
              <img
                src={merchant.logoUrl}
                alt=""
                className="w-9 h-9 rounded-lg object-cover shrink-0"
              />
            ) : (
              <span className="w-9 h-9 rounded-lg bg-orange-100 flex items-center justify-center text-lg shrink-0">
                🏪
              </span>
            )}
            <p className="font-bold text-[#1a1a2e]">
              {merchant?.name || "Nhà hàng"}
            </p>
          </div>
          <p className="text-sm text-gray-600">
            {merchant?.address || "Chưa có địa chỉ nhà hàng"}
          </p>
          {merchant?.phone && (
            <a
              href={`tel:${merchant.phone}`}
              className="inline-block text-sm text-[#ff6b35] font-semibold mt-1"
            >
              📞 Gọi nhà hàng: {merchant.phone}
            </a>
          )}
          {distanceToRestaurantKm != null && (
            <p className="text-sm text-gray-600">
              📏 Cách bạn {formatKm(distanceToRestaurantKm)}
              {distanceToRestaurantMin != null
                ? ` · ~${distanceToRestaurantMin} phút`
                : ""}
            </p>
          )}
        </div>

        {/* Điểm giao hàng */}
        <div className="bg-white rounded-2xl shadow-sm p-4 space-y-1">
          <p className="text-xs text-gray-400 font-semibold">
            🏠 GIAO CHO KHÁCH
          </p>
          <div className="flex items-center gap-2.5">
            {customerInfo?.avatar ? (
              <img
                src={customerInfo.avatar}
                alt=""
                className="w-9 h-9 rounded-full object-cover shrink-0"
              />
            ) : (
              <span className="w-9 h-9 rounded-full bg-gray-200 flex items-center justify-center text-lg shrink-0">
                👤
              </span>
            )}
            <div className="flex-1 min-w-0">
              {customerInfo?.fullName && (
                <p className="font-semibold text-[#1a1a2e]">
                  {customerInfo.fullName}
                </p>
              )}
              {customerInfo?.phone && (
                <a
                  href={`tel:${customerInfo.phone}`}
                  className="inline-block text-sm text-[#ff6b35] font-semibold"
                >
                  📞 Gọi khách: {customerInfo.phone}
                </a>
              )}
            </div>
            <button
              onClick={openChatWithCustomer}
              className="relative w-9 h-9 rounded-full bg-[#ff6b35]/10 text-[#ff6b35] flex items-center justify-center text-lg shrink-0 hover:bg-[#ff6b35]/20 transition"
              title="Nhắn tin với khách hàng"
            >
              💬
              {chatUnread > 0 && (
                <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center">
                  {chatUnread > 9 ? "9+" : chatUnread}
                </span>
              )}
            </button>
          </div>
          <p className="text-sm text-gray-600">{order.deliveryAddress}</p>
          {order.notes && (
            <p className="text-xs text-gray-400 bg-gray-50 rounded-lg px-3 py-1.5 inline-block mt-1">
              📝 {order.notes}
            </p>
          )}
        </div>

        {/* Món cần giao */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <h3 className="font-bold text-[#1a1a2e] mb-3">🛒 Món cần giao</h3>
          <div className="space-y-2">
            {order.items?.map((item: any, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="text-gray-700">
                  {item.quantity}x {item.name}
                </span>
                <span className="text-gray-600 font-medium">
                  {(
                    toNum(item.unitPrice) * toNum(item.quantity)
                  ).toLocaleString("vi-VN")}
                  ₫
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 pt-3 border-t border-gray-100 text-center">
            <span
              className={`text-sm font-semibold px-4 py-1.5 rounded-full ${isCod ? "bg-yellow-100 text-yellow-800" : "bg-blue-100 text-blue-800"}`}
            >
              {isCod
                ? "💵 Thanh toán COD (thu tiền mặt)"
                : "💳 Đã thanh toán qua thẻ"}
            </span>
          </div>
        </div>

        {/* Thông báo kết quả */}
        {message && (
          <div className="p-3 rounded-xl text-sm font-medium text-center bg-green-50 text-green-700">
            {message}
          </div>
        )}
        {error && (
          <div className="p-3 rounded-xl text-sm font-medium text-center bg-red-50 text-red-600">
            ❌ {error}
          </div>
        )}
      </main>

      {/* Hủy đơn / Giao hàng thất bại (Case 7 & 8) */}
      {dispatch &&
        (stage === "GOING_TO_RESTAURANT" || stage === "AT_RESTAURANT") && (
          <div className="max-w-5xl mx-auto px-4 pb-2">
            {!cancelOpen ? (
              <button
                onClick={() => setCancelOpen(true)}
                className="w-full bg-white border border-red-200 text-red-600 py-3 rounded-2xl font-semibold hover:bg-red-50 transition"
              >
                ❌ Hủy đơn
              </button>
            ) : (
              <div className="bg-white rounded-2xl shadow-sm p-4 border border-red-100">
                <p className="font-semibold text-gray-800 mb-2">
                  Lý do hủy đơn:
                </p>
                <div className="flex flex-wrap gap-2">
                  {["Xe hỏng", "Nhà hàng quá đông", "Lý do cá nhân"].map(
                    (r) => (
                      <button
                        key={r}
                        onClick={() => doCancel(r)}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-full border border-gray-200 text-sm hover:bg-red-50 disabled:opacity-50"
                      >
                        {r}
                      </button>
                    ),
                  )}
                </div>
                <button
                  onClick={() => setCancelOpen(false)}
                  className="mt-2 text-xs text-gray-400"
                >
                  Hủy bỏ
                </button>
              </div>
            )}
          </div>
        )}

      {dispatch && stage === "DELIVERING" && (
        <div className="max-w-5xl mx-auto px-4 pb-2">
          {!failOpen ? (
            <button
              onClick={() => setFailOpen(true)}
              className="w-full bg-white border border-amber-300 text-amber-700 py-3 rounded-2xl font-semibold hover:bg-amber-50 transition"
            >
              ⚠️ Giao hàng thất bại
            </button>
          ) : (
            <div className="bg-white rounded-2xl shadow-sm p-4 border border-amber-100 space-y-2">
              <p className="font-semibold text-gray-800">
                Lý do giao thất bại:
              </p>
              <div className="flex flex-wrap gap-2">
                {[
                  "Khách không nghe máy",
                  "Khách không có nhà",
                  "Khách từ chối nhận hàng",
                  "Giao nhầm địa chỉ",
                  "Đồ ăn bị hỏng",
                ].map((r) => (
                  <button
                    key={r}
                    onClick={() => setFailReason(r)}
                    className={`px-3 py-1.5 rounded-full border text-sm ${
                      failReason === r
                        ? "bg-amber-100 border-amber-300"
                        : "border-gray-200"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 pt-1">
                <span className="text-xs text-gray-500">Trách nhiệm:</span>
                <button
                  onClick={() => setFaultParty("CUSTOMER")}
                  className={`px-3 py-1.5 rounded-full text-sm border ${
                    faultParty === "CUSTOMER"
                      ? "bg-blue-100 border-blue-300"
                      : "border-gray-200"
                  }`}
                >
                  Lỗi khách
                </button>
                <button
                  onClick={() => setFaultParty("DRIVER")}
                  className={`px-3 py-1.5 rounded-full text-sm border ${
                    faultParty === "DRIVER"
                      ? "bg-blue-100 border-blue-300"
                      : "border-gray-200"
                  }`}
                >
                  Lỗi tôi
                </button>
              </div>

              {/* Bằng chứng ảnh — bắt buộc khi chọn "Lỗi khách" */}
              <div className="pt-1">
                <label className="text-xs text-gray-500">
                  Ảnh bằng chứng
                  {faultParty === "CUSTOMER" && (
                    <span className="text-red-500"> (bắt buộc)</span>
                  )}
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={uploadFailPhoto}
                  className="mt-1 text-xs text-gray-500 file:mr-2 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-1.5"
                />
                {photoUploading && (
                  <p className="text-xs text-gray-400 mt-1">Đang tải ảnh...</p>
                )}
                {failPhotoUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={failPhotoUrl}
                    alt="Bằng chứng"
                    className="mt-2 h-24 w-24 object-cover rounded-lg border border-gray-200"
                  />
                )}
              </div>

              <button
                onClick={doFail}
                disabled={
                  busy ||
                  !failReason ||
                  !faultParty ||
                  (faultParty === "CUSTOMER" && !failPhotoUrl)
                }
                className="w-full bg-red-500 text-white py-2.5 rounded-xl font-semibold disabled:opacity-50"
              >
                Xác nhận giao thất bại
              </button>
              <button
                onClick={() => setFailOpen(false)}
                className="w-full text-xs text-gray-400"
              >
                Hủy bỏ
              </button>
            </div>
          )}
        </div>
      )}

      {/* Nút hành động của bước hiện tại */}
      {stageMeta.actionLabel && (
        <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-5xl bg-white border-t border-gray-100 px-3 sm:px-4 pt-3 pb-safe-area shadow-[0_-2px_10px_rgba(0,0,0,0.06)] z-[70]">
          {stage === "DELIVERING" && (
            <button
              onClick={() =>
                simulating ? stopSimulation() : startSimulation()
              }
              disabled={busy}
              className={`w-full mb-2 py-2 rounded-xl text-xs font-bold border transition ${
                simulating
                  ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-100"
                  : "bg-blue-50 text-blue-600 border-blue-200 hover:bg-blue-100"
              }`}
            >
              {simulating
                ? "⏹ Dừng mô phỏng GPS"
                : "▶ Mô phỏng GPS (quán → khách)"}
            </button>
          )}
          <button
            onClick={() =>
              stage === "DELIVERING" && order.orderType !== "PICKUP"
                ? openProofDialog()
                : advance()
            }
            disabled={busy}
            className="w-full bg-[#ff6b35] text-white py-4 rounded-2xl font-bold text-base hover:bg-orange-600 disabled:opacity-50 transition flex items-center justify-center gap-2"
          >
            {busy ? (
              <>
                <span className="inline-block w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Đang xử lý...
              </>
            ) : (
              stageMeta.actionLabel
            )}
          </button>
          <p className="text-[11px] text-gray-400 text-center mt-1.5">
            {stage === "WAITING"
              ? "Khách sẽ nhận thông báo “Tài xế đang đến nhà hàng”"
              : stage === "GOING_TO_RESTAURANT"
                ? "Khách sẽ nhận thông báo “Tài xế đã đến nhà hàng”"
                : stage === "AT_RESTAURANT"
                  ? "Khách sẽ nhận thông báo “Tài xế đã nhận món, đang giao”"
                  : "Khách sẽ nhận thông báo “Đơn hàng đã được giao” · nhớ chụp ảnh món ăn"}
          </p>
        </div>
      )}

      <DeliveryProofDialog
        open={proofOpen}
        busy={busy}
        serverError={error}
        onClose={() => setProofOpen(false)}
        onConfirm={async (url) => advance(url)}
      />

      <ChatDrawer
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        conversationId={chatConversationId}
        myUserId={user?.id}
        counterpartName={customerInfo?.fullName || "Khách hàng"}
        counterpartAvatar={customerInfo?.avatar}
      />

      <ImageLightbox
        item={
          proofZoomUrl
            ? {
                url: proofZoomUrl,
                label: "Ảnh xác nhận giao hàng của tài xế",
              }
            : null
        }
        onClose={() => setProofZoomUrl("")}
      />
    </div>
  );
}
