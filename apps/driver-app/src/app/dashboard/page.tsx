"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  driverApi,
  orderApi,
  walletApi,
  dispatchApi,
} from "@mythfood/api-client";
import {
  useAuthStore,
  useLocationStore,
  LocationGate,
  haversineKm,
  formatDistance,
  canAccessApp,
  NotificationBell,
  InstallPrompt,
  ChatListDrawer,
  ChatDrawer,
  reverseGeocodeAddress,
  deliveryOptionMeta,
  deliveryPriorityRank,
} from "@mythfood/frontend-shared";
import DeliveryDrawer from "@/components/DeliveryDrawer";
import DeliveredOrdersDrawer from "@/components/DeliveredOrdersDrawer";
import DriverActiveOrderCard from "@/components/DriverActiveOrderCard";
import {
  acceptOrder as acceptDispatchOrder,
  friendlyError,
} from "@/lib/delivery-flow";
import { driverEarningOf } from "@/lib/order-money";

// ─── Helpers ────────────────────────────────────────────────
function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return parseFloat(v) || 0;
  return 0;
}

/** Đơn đã kết thúc — không còn chiếm slot của tài xế. */
const TERMINAL_ORDER_STATUSES = [
  "DELIVERED",
  "CANCELLED",
  "CANCELLED_NO_DRIVER",
  "DELIVERY_FAILED",
  "REJECTED",
];

// ≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡≡
export default function DriverDashboardPage() {
  const router = useRouter();
  const { isAuthenticated, user, clearAuth } = useAuthStore();

  const [driver, setDriver] = useState<any>(null);
  const [availableOrders, setAvailableOrders] = useState<any[]>([]);
  const [activeOrders, setActiveOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { location, hasLocation } = useLocationStore();
  const [driverAddress, setDriverAddress] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [showDeliveredDrawer, setShowDeliveredDrawer] = useState(false);
  const [chatListOpen, setChatListOpen] = useState(false);
  const [chatConversation, setChatConversation] = useState<any>(null);
  const [chatCounterpart, setChatCounterpart] = useState<{
    name: string;
    avatar?: string | null;
  }>({ name: "" });
  const [now, setNow] = useState(Date.now());
  const firstSeen = useRef<Record<string, number>>({});
  // Đơn đã bị ẩn (hết 60s hoặc tài xế từ chối) → không hiển thị lại trong phiên
  const hiddenOrderIds = useRef<Set<string>>(new Set());
  // Đơn đã từ chối (ghi nhận ở backend) → ẩn kể cả sau khi refresh trang.
  const declinedOrderIds = useRef<Set<string>>(new Set());
  // Trigger reload (vd: sau khi tài xế cập nhật trạng thái đơn từ floating card)
  const [reloadTick, setReloadTick] = useState(0);

  // Tick every second for the countdown timer on order cards
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Reverse geocode vị trí tài xế (lat/lng -> địa chỉ text)
  useEffect(() => {
    const lat =
      driver?.currentLatitude != null
        ? Number(driver.currentLatitude)
        : hasLocation && location
          ? location.latitude
          : null;
    const lng =
      driver?.currentLongitude != null
        ? Number(driver.currentLongitude)
        : hasLocation && location
          ? location.longitude
          : null;
    if (lat == null || lng == null) {
      setDriverAddress(null);
      return;
    }
    let cancelled = false;
    reverseGeocodeAddress(lat, lng)
      .then((address) => {
        if (!cancelled) setDriverAddress(address);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    driver?.currentLatitude,
    driver?.currentLongitude,
    hasLocation,
    location,
  ]);

  // Filter available orders within 5km of driver
  // Hiển thị tất cả đơn READY (sắp theo khoảng cách gần nhất), không giới hạn 5km
  // để khớp matching engine (mở rộng bán kính đến vô hạn).
  // Khi tài xế đang giữ đơn: chỉ nhận thêm được đơn SAVER (stacking).
  const busyWithOrders = activeOrders.some(
    (o: any) => !TERMINAL_ORDER_STATUSES.includes(o.status),
  );

  const nearbyOrders = [...availableOrders].sort((a: any, b: any) => {
    // Đang bận → ưu tiên hiển thị đơn SAVER (có thể gộp) trước.
    if (busyWithOrders) {
      const saverDiff =
        Number(b.deliveryOption === "SAVER") -
        Number(a.deliveryOption === "SAVER");
      if (saverDiff !== 0) return saverDiff;
    }

    // Đơn ưu tiên luôn đứng đầu để tài xế thấy và nhận trước.
    const rankDiff =
      deliveryPriorityRank(b.deliveryOption) -
      deliveryPriorityRank(a.deliveryOption);
    if (rankDiff !== 0) return rankDiff;

    const dist = (o: any) => {
      if (!hasLocation || !location) return Infinity;
      if (o.deliveryLatitude == null || o.deliveryLongitude == null)
        return Infinity;
      return haversineKm(
        location.latitude,
        location.longitude,
        Number(o.deliveryLatitude),
        Number(o.deliveryLongitude),
      );
    };
    return dist(a) - dist(b);
  });

  const priorityAvailable = nearbyOrders.filter(
    (o: any) => o.deliveryOption === "PRIORITY",
  ).length;

  // Stats (computed from real order data) — tài xế giữ 80% phí ship (20% hoa hồng nền tảng)
  const deliveredOrders = activeOrders.filter((o) => o.status === "DELIVERED");
  const isToday = (iso: string) => {
    const d = new Date(iso);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  };
  const todayEarnings = deliveredOrders
    .filter((o) => isToday(o.createdAt))
    .reduce((sum, o) => sum + driverEarningOf(o), 0);
  const weekEarnings = deliveredOrders.reduce(
    (sum, o) => sum + driverEarningOf(o),
    0,
  );
  const completedOrders = deliveredOrders.length;

  // Chỉ các đơn đang giao (chưa hoàn thành / chưa hủy) — loại bỏ các đơn đã kết thúc.
  const deliveringOrders = activeOrders.filter(
    (o) => !TERMINAL_ORDER_STATUSES.includes(o.status),
  );

  // Đang giữ đơn FAST/PRIORITY → không thể gộp thêm; chỉ đơn SAVER mới gộp được.
  const hasActiveNonSaverOrder = deliveringOrders.some(
    (o: any) => o.deliveryOption !== "SAVER",
  );

  // Tài xế bị tạm khóa nhận đơn (do hủy đơn quá nhiều) → backend trả về
  // danh sách đơn rỗng; hiển thị lý do để tài xế không bấm nhận vô ích.
  const acceptBlockedUntil = (driver as any)?.acceptBlockedUntil as
    | string
    | null
    | undefined;
  const acceptBlockedRemainingMs = acceptBlockedUntil
    ? new Date(acceptBlockedUntil).getTime() - now
    : 0;
  const isAcceptBlocked = acceptBlockedRemainingMs > 0;

  // Phase 2: tài xế có thể giữ nhiều đơn SAVER cùng lúc.
  const activeOrder = deliveringOrders[0] ?? null;

  const remainingSeconds = (orderId: string): number => {
    const seen = firstSeen.current[orderId];
    if (!seen) return 60;
    return Math.max(0, 60 - Math.floor((now - seen) / 1000));
  };

  // Load driver data
  useEffect(() => {
    if (!isAuthenticated) {
      router.push("/login");
      return;
    }
    if (!canAccessApp(user?.roles, "DRIVER")) {
      clearAuth();
      router.push("/login");
      return;
    }
    let interval: any;
    async function load() {
      try {
        const dRes = await driverApi.getByUserId(user?.id || "");
        const d = (dRes as any).data ?? dRes;
        setDriver(d);
        if (d && d.status === "ACTIVE") {
          const [availRes, activeRes, declinedRes, eligibleRes] =
            await Promise.all([
              orderApi.list({ status: "READY_FOR_PICKUP", take: 20 }),
              orderApi.listByDriver(d.id),
              dispatchApi.getDeclinedOrderIds(d.id).catch(() => null),
              dispatchApi.getAvailableForDriver(d.id).catch(() => null),
            ]);
          // Cập nhật danh sách đơn đã từ chối (tồn tại qua các lần refresh).
          // API lỗi → giữ nguyên danh sách đang biết, tránh đơn vừa từ chối
          // bị hiện lại chỉ vì 1 lần gọi mạng thất bại.
          const declined = (declinedRes as any)?.data;
          if (Array.isArray(declined)) {
            declinedOrderIds.current = new Set(declined);
          }
          const availItems = (availRes as any).items || [];
          // activeRes may return all orders assigned to this driver (including DELIVERED)
          const allDriverOrders = Array.isArray(activeRes) ? activeRes : [];
          // Đảm bảo đơn tài xế đang nhận (currentOrderId) luôn hiện trên floating card
          // ngay cả khi order chưa OUT_FOR_DELIVERY (driver_id của order chưa được set).
          const currentOrderId = (d as any)?.currentOrderId;
          if (
            currentOrderId &&
            !allDriverOrders.some((o: any) => o.id === currentOrderId)
          ) {
            try {
              const co = await orderApi.getById(currentOrderId);
              if (co) allDriverOrders.push(co);
            } catch {
              /* ignore */
            }
          }
          setActiveOrders(allDriverOrders);

          // Đơn tài xế đang giữ (kể cả các đơn gộp SAVER) → không hiện lại
          // trong danh sách "đơn hàng gần bạn".
          const handledOrderIds = new Set<string>();
          for (const o of allDriverOrders) {
            if (!TERMINAL_ORDER_STATUSES.includes(o.status)) {
              handledOrderIds.add(o.id);
            }
          }
          const driverOrderIds = Array.isArray((d as any).currentOrderIds)
            ? (d as any).currentOrderIds
            : [];
          for (const id of driverOrderIds) {
            if (id) handledOrderIds.add(id);
          }
          if (currentOrderId) handledOrderIds.add(currentOrderId);

          // Backend đã áp dụng đúng luật nhận đơn (rảnh hoặc còn slot gộp
          // SAVER cùng tuyến, không bị khóa, chưa có tài xế khác...). Chỉ
          // hiển thị đơn nằm trong danh sách đủ điều kiện; nếu API lỗi thì
          // giữ hành vi cũ (vẫn cho bấm nhận, backend sẽ chặn nếu không hợp lệ).
          const eligibleResponse = (eligibleRes as any)?.data;
          const eligibleDispatches: any[] | null = Array.isArray(
            eligibleResponse,
          )
            ? eligibleResponse
            : null;
          const eligibleOrderIds = new Set<string>(
            (eligibleDispatches ?? [])
              .map((dispatch: any) => dispatch.orderId)
              .filter(Boolean),
          );

          const availList = (
            Array.isArray(availItems) ? availItems : []
          ).filter(
            (o: any) =>
              !hiddenOrderIds.current.has(o.id) &&
              !handledOrderIds.has(o.id) &&
              // Đơn đã từ chối luôn bị ẩn — kể cả khi backend trả về danh
              // sách đủ điều kiện (phòng trường hợp dispatch được tạo lại).
              !declinedOrderIds.current.has(o.id) &&
              // Chỉ hiển thị đơn backend xác nhận đủ điều kiện; nếu API lỗi
              // thì giữ hành vi cũ (vẫn cho bấm nhận, backend sẽ chặn nếu sai).
              (eligibleDispatches == null || eligibleOrderIds.has(o.id)),
          );
          const seen = firstSeen.current;
          for (const o of availList) {
            if (!seen[o.id]) seen[o.id] = Date.now();
          }
          setAvailableOrders(availList);
        }
      } catch {
        /* ignore */
      } finally {
        setLoading(false);
      }
    }
    load();
    interval = setInterval(load, 10000);
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isAuthenticated, user, router, reloadTick]);

  // ─── Actions ──────────────────────────────────────────────
  async function toggleOnline() {
    if (!driver) return;
    try {
      const isOnline = driver.onlineStatus === "ONLINE";
      const res = isOnline
        ? await driverApi.goOffline(driver.id)
        : await driverApi.goOnline(driver.id);
      setDriver((res as any).data ?? res);
    } catch {
      /* ignore */
    }
  }

  const [walletBalance, setWalletBalance] = useState(0);
  const [heldBalance, setHeldBalance] = useState(0);
  const [availableBalance, setAvailableBalance] = useState(0);
  const [codEligible, setCodEligible] = useState(false);
  const [hasActiveCOD, setHasActiveCOD] = useState(false);
  const [codCheckLoading, setCodCheckLoading] = useState(false);

  // Check COD eligibility when driver loads
  useEffect(() => {
    if (!driver) return;
    async function checkWallet() {
      try {
        const eligibility = await walletApi.checkCodEligibility(driver.id);
        setWalletBalance(eligibility.balance || 0);
        setHeldBalance(eligibility.heldBalance || 0);
        setAvailableBalance(
          eligibility.availableBalance || eligibility.balance || 0,
        );
        setCodEligible(eligibility.eligible || false);
        setHasActiveCOD(eligibility.hasActiveCOD || false);
      } catch {
        /* wallet service unavailable - assume not eligible */
      }
    }
    checkWallet();
  }, [driver]);

  async function acceptOrder(orderId: string) {
    if (!driver) return;
    setCodCheckLoading(true);
    try {
      // Find the order to check its payment method
      const order = availableOrders.find((o) => o.id === orderId);
      const isCardOrder =
        order?.paymentMethod === "CREDIT_CARD" ||
        order?.paymentMethod === "STRIPE";

      // Only check COD eligibility for COD (cash) orders
      if (!isCardOrder) {
        // Re-check COD eligibility before accepting
        let eligible = codEligible;
        try {
          const eligibility = await walletApi.checkCodEligibility(driver.id);
          eligible = eligibility.eligible || false;
          setWalletBalance(eligibility.balance || 0);
          setCodEligible(eligible);
        } catch {
          // If wallet service unavailable, REJECT (fail-safe)
          alert("⚠️ Không thể kiểm tra số dư ví. Vui lòng thử lại sau.");
          return;
        }

        if (!eligible) {
          if (hasActiveCOD) {
            alert(
              `⚠️ Không đủ khả dụng để nhận thêm COD!\n\n` +
                `💰 Khả dụng: ${availableBalance.toLocaleString("vi-VN")}₫\n` +
                `🔒 Đang giữ: ${heldBalance.toLocaleString("vi-VN")}₫\n` +
                `📦 Tổng ví: ${walletBalance.toLocaleString("vi-VN")}₫\n\n` +
                `Vui lòng hoàn thành đơn COD đang giao trước khi nhận thêm.`,
            );
          } else {
            alert(
              `⚠️ Cần nạp đủ 2.000.000₫ để nhận đơn COD đầu tiên!\n\n` +
                `💰 Số dư hiện tại: ${walletBalance.toLocaleString("vi-VN")}₫\n` +
                `💸 Cần nạp thêm: ${(2000000 - walletBalance).toLocaleString("vi-VN")}₫\n\n` +
                `Vui lòng nạp thêm tiền vào ví trước khi nhận đơn.`,
            );
          }
          return;
        }
      }

      await acceptDispatchOrder(
        order,
        driver.id,
        undefined,
        location ?? undefined,
      );
      // Chuyển ngay đơn sang danh sách “Đơn đang giao” để hiển thị nút trạng thái kế tiếp
      if (order) {
        setActiveOrders((prev) => [
          order,
          ...prev.filter((x) => x.id !== order.id),
        ]);
      }
      setAvailableOrders(availableOrders.filter((o) => o.id !== orderId));
      // Mở trang giao hàng theo đúng yêu cầu: bấm nhận đơn → /delivery/[mã đơn]
      router.push(`/delivery/${orderId}`);
      setDriver(((await driverApi.getById(driver.id)) as any).data ?? driver);
    } catch (err: any) {
      alert(friendlyError(err, "Không nhận được đơn này. Vui lòng thử lại."));
    } finally {
      setCodCheckLoading(false);
    }
  }

  async function declineOrder(orderId: string) {
    // Xóa khỏi danh sách ngay (optimistic UI) và ẩn trong phiên
    hiddenOrderIds.current.add(orderId);
    declinedOrderIds.current.add(orderId);
    setAvailableOrders((prev) => prev.filter((o) => o.id !== orderId));

    if (!driver) return;
    try {
      // Tìm dispatch của đơn này
      const dRes: any = await dispatchApi.getByOrder(orderId).catch(() => null);
      const dispatch = dRes?.data ?? null;
      if (dispatch?.id) {
        // Case 4: luôn ghi nhận tài xế đã từ chối → backend không gán lại đơn này
        // cho tài xế nữa (dù dispatch đang MATCHING hay gán cho người khác).
        await dispatchApi.recordDriverDecline(dispatch.id, driver.id);

        // Đồng bộ lại danh sách từ chối từ backend (nguồn bền vững, không mất
        // khi dispatch bị xoá/tạo lại). Lỗi mạng → giữ danh sách cục bộ.
        try {
          const declinedRes: any = await dispatchApi.getDeclinedOrderIds(
            driver.id,
          );
          const declined = declinedRes?.data;
          if (Array.isArray(declined)) {
            declinedOrderIds.current = new Set(declined);
          }
        } catch {
          /* giữ danh sách cục bộ */
        }

        // Nếu đơn đang gán cho chính tài xế này và chờ phản hồi → từ chối
        // để backend tìm tài xế khác ngay lập tức.
        if (
          dispatch.status === "DRIVER_ASSIGNED" &&
          dispatch.driverId === driver.id
        ) {
          await dispatchApi.driverDecline(dispatch.id, {
            driverId: driver.id,
            reason: "OTHER",
            detail: "Tài xế từ chối",
          });
        }
      }
    } catch {
      /* non-fatal */
    }
  }

  // ─── Hết 60s phản hồi → đơn tự động mất & backend tìm tài xế mới ─────
  useEffect(() => {
    if (!driver) return;
    const expired = availableOrders.filter((o) => remainingSeconds(o.id) <= 0);
    if (expired.length === 0) return;
    for (const o of expired) {
      declineOrder(o.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);

  // ─── Loading ───────────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f0f2f5]">
        <div className="text-center">
          <div className="animate-spin w-10 h-10 border-4 border-[#ff6b35] border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-gray-500">Đang tải...</p>
        </div>
      </div>
    );
  }

  // ─── No driver ────────────────────────────────────────────
  if (!driver) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f0f2f5] px-4">
        <div className="text-center bg-white rounded-2xl shadow-sm p-8 sm:p-10 max-w-md">
          <p className="text-5xl mb-4">🛵</p>
          <p className="text-xl font-bold text-[#1a1a2e] mb-2">
            Bạn chưa đăng ký tài xế
          </p>
          <p className="text-gray-500 text-sm mb-6">
            Đăng ký để bắt đầu nhận đơn và kiếm tiền
          </p>
          <Link
            href="/register"
            className="bg-[#ff6b35] text-white px-6 py-2.5 rounded-xl font-semibold hover:bg-orange-600 transition"
          >
            Đăng ký ngay
          </Link>
        </div>
      </div>
    );
  }

  // ─── Inactive / Pending approval ──────────────────────────
  if (driver.status === "INACTIVE") {
    return (
      <div className="min-h-screen bg-[#f0f2f5]">
        <header className="bg-[#1a1a2e] px-4 py-4">
          <div className="max-w-5xl mx-auto flex items-center justify-between">
            <div className="text-xl font-extrabold text-white">
              MyTh<span className="text-[#ff6b35]">Food</span>
            </div>
            <button
              onClick={() => {
                clearAuth();
                router.push("/");
              }}
              className="text-sm text-gray-400 hover:text-red-500 transition"
            >
              Đăng xuất
            </button>
          </div>
        </header>
        <main className="max-w-2xl mx-auto px-4 py-16">
          <div className="bg-white rounded-2xl shadow-sm p-8 sm:p-10 text-center">
            <div className="text-6xl mb-6">⏳</div>
            <h2 className="text-2xl font-bold text-[#e67e22] mb-3">
              Đang chờ duyệt
            </h2>
            <div className="bg-orange-50 border border-orange-200 rounded-xl p-5 mb-6">
              <p className="text-orange-800 font-medium mb-2">
                Hồ sơ của bạn đang chờ Admin duyệt
              </p>
              <p className="text-orange-700 text-sm">
                Admin sẽ duyệt hồ sơ trong 24-48h. Bạn sẽ nhận thông báo khi tài
                khoản được kích hoạt.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4 text-sm text-gray-500 mb-6">
              <div className="bg-gray-50 rounded-xl p-3">
                <p className="font-medium text-gray-700">Tên</p>
                <p>{driver.fullName}</p>
              </div>
              <div className="bg-gray-50 rounded-xl p-3">
                <p className="font-medium text-gray-700">Loại xe</p>
                <p>{driver.vehicleType}</p>
              </div>
              <div className="bg-gray-50 rounded-xl p-3">
                <p className="font-medium text-gray-700">Biển số</p>
                <p>{driver.vehicleRegistrationNumber}</p>
              </div>
              <div className="bg-gray-50 rounded-xl p-3">
                <p className="font-medium text-gray-700">SĐT</p>
                <p>{driver.phoneNumber}</p>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const isOnline = driver.onlineStatus === "ONLINE";
  const driverLat =
    driver?.currentLatitude != null
      ? Number(driver.currentLatitude)
      : hasLocation && location
        ? location.latitude
        : null;
  const driverLng =
    driver?.currentLongitude != null
      ? Number(driver.currentLongitude)
      : hasLocation && location
        ? location.longitude
        : null;

  // ═══════════════ ACTIVE DASHBOARD ═══════════════════════════
  return (
    <>
      <LocationGate />
      <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#f0f2f5] flex flex-col">
        {/* ≡≡≡≡≡ HEADER ≡≡≡≡≡ */}
        <header className="w-full bg-[#1a1a2e] px-3 sm:px-6 py-3 sm:py-4 text-white">
          <div className="max-w-[1600px] mx-auto w-full">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xl sm:text-2xl font-extrabold shrink-0">
                MyTh<span className="text-[#ff6b35]">Food</span>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
                <div className="hidden sm:flex items-center gap-3">
                  <Link
                    href="/location"
                    className="text-lg sm:text-xl hover:scale-110 transition-transform"
                    title="Cập nhật vị trí"
                  >
                    📍
                  </Link>
                  <Link
                    href="/complaints"
                    className="text-lg sm:text-xl hover:scale-110 transition-transform"
                    title="Khiếu nại & hỗ trợ"
                  >
                    🛡️
                  </Link>
                </div>
                <button
                  onClick={() => setChatListOpen(true)}
                  className="relative text-lg sm:text-xl hover:scale-110 transition-transform"
                  title="Tin nhắn"
                >
                  💬
                </button>
                <button
                  onClick={() => setShowDeliveredDrawer(true)}
                  className="relative text-lg sm:text-xl hover:scale-110 transition-transform"
                  title="Lịch sử đơn"
                >
                  📦
                  {activeOrders.length > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-green-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                      {activeOrders.length}
                    </span>
                  )}
                </button>
                <div className="hidden sm:block">
                  <NotificationBell userId={user?.id} />
                </div>
                <button
                  onClick={() => {
                    clearAuth();
                    router.push("/");
                  }}
                  title="Đăng xuất"
                  aria-label="Đăng xuất"
                  className="text-xs bg-white/10 hover:bg-white/20 px-2 sm:px-3 py-1.5 rounded-lg transition whitespace-nowrap"
                >
                  <span className="sm:hidden">⎋</span>
                  <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              </div>
            </div>

            {/* Driver status card */}
            <div className="mt-3 flex items-center gap-4 bg-white/8 rounded-2xl p-3 sm:p-4">
              <Link
                href="/profile"
                className="w-11 h-11 bg-[#ff6b35] rounded-full flex items-center justify-center text-white font-bold text-lg shrink-0 hover:scale-105 transition-transform"
              >
                {(driver.fullName || "?")[0].toUpperCase()}
              </Link>
              <div className="flex-1 min-w-0">
                <Link
                  href="/profile"
                  className="font-semibold text-sm sm:text-base truncate hover:text-[#ff6b35] transition block"
                >
                  {driver.fullName}
                </Link>
                <p
                  className={`text-xs font-medium ${isOnline ? "text-[#2ecc71]" : "text-gray-400"}`}
                >
                  {isOnline ? "🟢 Đang online" : "⚫ Đang offline"}
                </p>
              </div>
              <button
                onClick={toggleOnline}
                className={`px-4 sm:px-6 py-2 rounded-full text-sm font-bold transition-all ${
                  isOnline
                    ? "bg-[#e74c3c] hover:bg-red-600 text-white"
                    : "bg-[#2ecc71] hover:bg-green-600 text-white"
                }`}
              >
                {isOnline ? "Offline" : "Online"}
              </button>
            </div>
          </div>
        </header>

        {/* ≡≡≡≡≡ MAIN ≡≡≡≡≡ */}
        {/* pb-driver-nav: chừa chỗ cho Bottom Nav (mobile) để cụm nút
            "Từ chối / Nhận đơn" của thẻ đơn cuối cùng không bị che. */}
        <main
          className={`max-w-[1600px] mx-auto px-3 sm:px-6 pt-4 sm:pt-6 pb-driver-nav lg:pb-6 w-full min-w-0 ${
            activeOrder ? "pb-driver-nav-stack" : ""
          }`}
        >
          {/* ─── QUICK ACTIONS ─── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 mb-6">
            {[
              {
                icon: "💰",
                label: "Ví",
                href: "/wallet",
                color: "from-green-500 to-emerald-600",
              },
              {
                icon: "🗺️",
                label: "Bản đồ",
                href: "/location",
                color: "from-blue-500 to-cyan-600",
              },
              {
                icon: "📊",
                label: "Thu nhập",
                href: "/earnings",
                color: "from-purple-500 to-pink-600",
              },
              {
                icon: "📦",
                label: "Đơn hàng",
                href: "/orders",
                color: "from-orange-500 to-red-500",
              },
            ].map((a) => (
              <Link
                key={a.href}
                href={a.href}
                className={`bg-gradient-to-br ${a.color} rounded-2xl p-3 sm:p-4 text-center text-white shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all`}
              >
                <span className="text-2xl block mb-1">{a.icon}</span>
                <span className="text-xs font-semibold whitespace-nowrap">
                  {a.label}
                </span>
              </Link>
            ))}
          </div>

          {/* ─── EARNINGS ─── */}
          <div className="bg-white rounded-2xl shadow-sm p-4 sm:p-5 grid grid-cols-3 gap-2 sm:gap-4 text-center mb-6">
            {[
              {
                label: "Hôm nay",
                value: `${(todayEarnings / 1000).toFixed(0)}.000đ`,
                color: "text-[#ff6b35]",
              },
              {
                label: "Tuần này",
                value: `${(weekEarnings / 1_000_000).toFixed(1)}trđ`,
                color: "text-[#1a1a2e]",
              },
              {
                label: "Đơn hoàn thành",
                value: completedOrders.toLocaleString("vi-VN"),
                color: "text-[#2ecc71]",
              },
            ].map((s, i) => (
              <div key={i} className="min-w-0">
                <p className="text-[11px] sm:text-xs text-gray-400">
                  {s.label}
                </p>
                <p
                  className={`text-sm sm:text-xl font-extrabold mt-0.5 break-words ${s.color}`}
                >
                  {s.value}
                </p>
              </div>
            ))}
          </div>

          {/* ─── LOCATION STATUS ─── */}
          <Link
            href="/location"
            className="block bg-gradient-to-br from-[#1a1a2e] to-[#2d2d44] rounded-2xl p-6 text-white text-center mb-6 relative overflow-hidden hover:shadow-lg transition-shadow cursor-pointer"
          >
            <div className="absolute top-3 right-4 bg-white/15 px-3 py-1 rounded-full text-xs font-semibold">
              {isOnline ? "🟢 Đang hoạt động" : "⚫ Offline"}
            </div>
            <div className="text-4xl mb-2">📍</div>
            <p className="font-semibold text-lg">
              {isOnline
                ? deliveringOrders.length > 0
                  ? "Đang trên đường giao hàng"
                  : "Đang chờ đơn hàng mới"
                : "Hãy bật Online để nhận đơn"}
            </p>
            <p className="text-sm text-white/50 mt-1">
              {isOnline
                ? `${nearbyOrders.length} đơn đang chờ gần bạn`
                : "Nhấn nút Online để bắt đầu"}
            </p>
            <p className="text-xs text-white/70 mt-2">
              {driverLat != null && driverLng != null ? (
                <>
                  📍 {driverAddress || "Vị trí hiện tại"}{" "}
                  <span className="font-mono text-white/50">
                    ({driverLat.toFixed(6)}, {driverLng.toFixed(6)})
                  </span>
                </>
              ) : (
                "📍 Chưa có vị trí"
              )}
            </p>
            <div className="mt-3 text-xs text-white/30">
              👆 Nhấn để cập nhật vị trí của bạn
            </div>
          </Link>

          {/* ─── ĐƠN ĐANG GIỮ (SAVER STACKING) ─── */}
          {deliveringOrders.length > 0 && (
            <div className="bg-white rounded-2xl shadow-sm p-4 mb-4">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-sm font-bold text-[#1a1a2e]">
                  🧺 Đơn đang giữ ({deliveringOrders.length})
                </h2>
                {activeOrder && (
                  <Link
                    href={`/delivery/${activeOrder.id}`}
                    className="text-xs font-semibold text-[#ff6b35] hover:underline"
                  >
                    Mở lộ trình →
                  </Link>
                )}
              </div>
              <div className="space-y-2">
                {deliveringOrders.map((o: any) => (
                  <Link
                    key={o.id}
                    href={`/delivery/${o.id}`}
                    className="flex items-center gap-3 min-w-0 p-2.5 rounded-xl border border-gray-100 hover:border-gray-300 transition"
                  >
                    <span className="text-lg shrink-0">
                      {o.deliveryOption === "SAVER" ? "🐢" : "🛵"}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-gray-800">
                        Đơn #{o.id?.slice(0, 8)}
                      </span>
                      <span className="block text-xs text-gray-400 line-clamp-2 break-words">
                        {o.deliveryAddress || "Đang cập nhật địa chỉ"}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 text-[10px] px-2 py-0.5 rounded-full font-semibold ${deliveryOptionMeta(o.deliveryOption).badgeClass}`}
                    >
                      {deliveryOptionMeta(o.deliveryOption).label}
                    </span>
                  </Link>
                ))}
              </div>
              {deliveringOrders.some(
                (o: any) => o.deliveryOption === "SAVER",
              ) && (
                <p className="text-[11px] text-emerald-700 bg-emerald-50 rounded-lg px-2.5 py-1.5 mt-2">
                  🐢 Bạn có thể nhận thêm đơn Tiết kiệm cùng tuyến (tối đa 3
                  đơn).
                </p>
              )}
            </div>
          )}

          {/* ─── AVAILABLE ORDERS ─── */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-bold text-[#1a1a2e]">
                📦 Đơn hàng gần bạn ({nearbyOrders.length})
                {priorityAvailable > 0 && (
                  <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 font-bold align-middle">
                    ⚡ {priorityAvailable} ưu tiên
                  </span>
                )}
              </h2>
              {nearbyOrders.length > 0 && (
                <Link
                  href="/orders"
                  className="text-sm font-semibold text-[#ff6b35] hover:underline"
                >
                  Xem tất cả →
                </Link>
              )}
            </div>

            {!isOnline ? (
              <div className="bg-white rounded-2xl shadow-sm p-8 text-center">
                <p className="text-3xl mb-2">🔒</p>
                <p className="text-gray-400 text-sm">
                  Bật Online để xem đơn hàng gần bạn
                </p>
              </div>
            ) : nearbyOrders.length === 0 ? (
              <div className="bg-white rounded-2xl shadow-sm p-8 text-center">
                <p className="text-3xl mb-2">
                  {isAcceptBlocked ? "⛔" : busyWithOrders ? "🧺" : "📦"}
                </p>
                <p className="text-gray-500 text-sm font-medium">
                  {isAcceptBlocked
                    ? "Tài khoản đang tạm khóa nhận đơn"
                    : busyWithOrders
                      ? hasActiveNonSaverOrder
                        ? "Bạn đang giao đơn Nhanh/Ưu tiên nên chưa thể nhận thêm đơn."
                        : "Chưa có đơn Tiết kiệm nào phù hợp để gộp cùng tuyến."
                      : "Chưa có đơn hàng nào sẵn sàng gần bạn (trong 5km)"}
                </p>
                <p className="text-xs text-gray-400 mt-1">
                  {isAcceptBlocked
                    ? `Bạn có thể nhận đơn lại sau ${Math.ceil(acceptBlockedRemainingMs / 60000)} phút (do hủy đơn quá nhiều).`
                    : busyWithOrders
                      ? hasActiveNonSaverOrder
                        ? "Hoàn thành đơn hiện tại rồi nhận đơn mới."
                        : "Hệ thống chỉ hiện đơn SAVER còn slot, cùng tuyến và không làm lộ trình dài hơn 3km."
                      : "Hãy đợi thêm đơn mới..."}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {nearbyOrders.map((o: any) => (
                  <div
                    key={o.id}
                    className={`bg-white rounded-2xl shadow-sm p-4 sm:p-5 hover:shadow-md transition-all ${
                      o.deliveryOption === "PRIORITY"
                        ? "border-l-4 border-l-orange-400 ring-1 ring-orange-100"
                        : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <div className="min-w-0 flex flex-wrap items-center gap-1">
                        <span className="font-semibold text-gray-800">
                          #{o.id?.slice(0, 8)}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ml-1 ${o.paymentMethod === "CREDIT_CARD" ? "bg-purple-100 text-purple-700" : "bg-green-100 text-green-700"}`}
                        >
                          {o.paymentMethod === "CREDIT_CARD"
                            ? "💳 Thẻ"
                            : "💵 COD"}
                        </span>
                        <span className="text-xs bg-[#e8f5e9] text-[#2e7d32] px-2.5 py-0.5 rounded-full font-semibold ml-2">
                          📦 Sẵn sàng
                        </span>
                        {o.deliveryOption && o.deliveryOption !== "FAST" && (
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ml-1 ${deliveryOptionMeta(o.deliveryOption).badgeClass}`}
                          >
                            {deliveryOptionMeta(o.deliveryOption).icon}{" "}
                            {deliveryOptionMeta(o.deliveryOption).label}
                          </span>
                        )}
                        {busyWithOrders && o.deliveryOption === "SAVER" && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold ml-1 bg-emerald-100 text-emerald-700">
                            🧺 Gộp cùng tuyến
                          </span>
                        )}
                      </div>
                      <span className="text-[#ff6b35] font-bold text-lg shrink-0 ml-3">
                        {toNum(o.totalAmount).toLocaleString("vi-VN")}₫
                      </span>
                    </div>
                    <div className="text-sm text-gray-500 space-y-1.5 mb-3">
                      <p className="flex items-start gap-1 min-w-0">
                        <span className="shrink-0">📍</span>{" "}
                        <span className="min-w-0 line-clamp-2 break-words">
                          Giao đến: {o.deliveryAddress}
                        </span>
                      </p>
                      {o.items && (
                        <p className="flex items-center gap-1">
                          <span>🛒</span>{" "}
                          {o.items
                            .slice(0, 3)
                            .map((i: any) => `${i.quantity}x ${i.name}`)
                            .join(", ")}
                          {o.items.length > 3 ? "..." : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-xs text-gray-500 mb-2">
                      <span>⏱ Thời gian phản hồi</span>
                      <span
                        className={`font-bold ${remainingSeconds(o.id) <= 10 ? "text-red-500" : "text-[#ff6b35]"}`}
                      >
                        {remainingSeconds(o.id)}s
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => declineOrder(o.id)}
                        className="flex-1 bg-gray-100 text-gray-600 py-2.5 rounded-xl text-sm font-semibold hover:bg-gray-200 transition"
                      >
                        Từ chối
                      </button>
                      <button
                        onClick={() => acceptOrder(o.id)}
                        className="flex-1 bg-[#ff6b35] text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-orange-600 transition"
                      >
                        {busyWithOrders && o.deliveryOption === "SAVER"
                          ? "🧺 Nhận gộp đơn"
                          : "✅ Nhận đơn"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>

        {/* Floating card đơn đang giao (1 đơn duy nhất) */}
        <DriverActiveOrderCard orderId={activeOrder?.id ?? null} />

        {/* Lịch sử đơn (tất cả trạng thái: thành công, thất bại, đã hủy...) */}
        <DeliveredOrdersDrawer
          open={showDeliveredDrawer}
          onClose={() => setShowDeliveredDrawer(false)}
          orders={[...activeOrders].sort(
            (a: any, b: any) =>
              new Date(b.updatedAt || b.createdAt).getTime() -
              new Date(a.updatedAt || a.createdAt).getTime(),
          )}
          onSelectOrder={(id) => setSelectedOrderId(id)}
        />

        {/* Delivery drawer */}
        <DeliveryDrawer
          orderId={selectedOrderId}
          onClose={() => setSelectedOrderId(null)}
        />

        {/* Chat drawers */}
        <ChatListDrawer
          open={chatListOpen}
          onClose={() => setChatListOpen(false)}
          myUserId={user?.id}
          onOpenConversation={(conv, counterpart) => {
            setChatConversation(conv);
            setChatCounterpart(counterpart);
            setChatListOpen(false);
          }}
        />
        <ChatDrawer
          open={!!chatConversation}
          onClose={() => setChatConversation(null)}
          conversationId={chatConversation?.id ?? null}
          myUserId={user?.id}
          counterpartName={chatCounterpart.name}
          counterpartAvatar={chatCounterpart.avatar}
        />

        <footer className="bg-[#1a1a2e] text-white/60 py-6 mt-auto hidden lg:block">
          <div className="max-w-[1600px] mx-auto px-4 text-center text-xs">
            © {new Date().getFullYear()} MyThFood Driver · Nền tảng giao đồ ăn
            hàng đầu Việt Nam
          </div>
        </footer>

        {/* PWA: mời tài xế cài app vào màn hình chính (Android 1 click / iOS hướng dẫn) */}
        <InstallPrompt
          appName="MyThFood Driver"
          accent="blue"
          icon="🛵"
          description="Cài để nhận thông báo đơn mới nhanh hơn và mở thẳng vào trang làm việc."
        />

        {/* ≡≡≡≡≡ MOBILE BOTTOM NAV ≡≡≡≡≡ */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-white flex justify-around pt-2 pb-safe-area border-t border-gray-100 shadow-[0_-2px_10px_rgba(0,0,0,0.05)] z-[100]">
          <Link
            href="/dashboard"
            className="flex flex-col items-center text-[10px] text-[#ff6b35] no-underline"
          >
            <span className="text-[22px]">🏠</span>
            <span>Trang chủ</span>
          </Link>
          <Link
            href="/orders"
            className="flex flex-col items-center text-[10px] text-gray-400 no-underline"
          >
            <span className="text-[22px]">📦</span>
            <span>Đơn hàng</span>
          </Link>
          <Link
            href="/map"
            className="flex flex-col items-center text-[10px] text-gray-400 no-underline"
          >
            <span className="text-[22px]">🗺️</span>
            <span>Bản đồ</span>
          </Link>
          <Link
            href="/earnings"
            className="flex flex-col items-center text-[10px] text-gray-400 no-underline"
          >
            <span className="text-[22px]">💰</span>
            <span>Thu nhập</span>
          </Link>
          <Link
            href="/complaints"
            className="flex flex-col items-center text-[10px] text-gray-400 no-underline"
          >
            <span className="text-[22px]">🛡️</span>
            <span>Khiếu nại</span>
          </Link>
          <Link
            href="/profile"
            className="flex flex-col items-center text-[10px] text-gray-400 no-underline"
          >
            <span className="text-[22px]">👤</span>
            <span>Tài khoản</span>
          </Link>
        </nav>
      </div>
    </>
  );
}
