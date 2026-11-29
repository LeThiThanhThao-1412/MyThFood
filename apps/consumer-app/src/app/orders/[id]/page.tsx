"use client";
import ConsumerShell from "@/components/ConsumerShell";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  orderApi,
  reviewApi,
  dispatchApi,
  uploadApi,
  driverApi,
  merchantApi,
  chatApi,
  resolutionApi,
  trackingSocketClient,
} from "@mythfood/api-client";
import type { TrackingUpdate } from "@mythfood/api-client";

import {
  useAuthStore,
  fetchRoute,
  ChatDrawer,
  useChatUnread,
  deliveryOptionMeta,
  ImageLightbox,
} from "@mythfood/frontend-shared";
import type { RouteInfo } from "@mythfood/frontend-shared";
import { reorderOrder } from "@/lib/reorder";
import OrderChangeRequestCard from "@/components/OrderChangeRequestCard";

const TrackingMap = dynamic(
  () => import("@mythfood/frontend-shared/components/MapView"),
  {
    ssr: false,
    loading: () => (
      <div className="h-[260px] w-full animate-pulse bg-gray-100" />
    ),
  },
);

const DRIVER_STATUS_LABELS: Record<string, { icon: string; text: string }> = {
  MATCHING: { icon: "🔎", text: "Đang tìm tài xế..." },
  DRIVER_ASSIGNED: { icon: "📩", text: "Đã ghép tài xế, chờ tài xế nhận đơn" },
  DRIVER_ACCEPTED: { icon: "🛵", text: "Tài xế đang đến nhà hàng" },
  DRIVER_ARRIVED: { icon: "🏪", text: "Tài xế đã đến nhà hàng" },
  PICKED_UP: { icon: "📦", text: "Tài xế đã nhận món, đang giao" },
  DELIVERING: { icon: "🚚", text: "Tài xế đang giao tới bạn" },
  DELIVERED: { icon: "✅", text: "Đơn hàng đã được giao" },
  DELIVERY_FAILED: { icon: "❌", text: "Giao hàng thất bại" },
};

const STEPS = [
  { key: "PENDING", icon: "📦", label: "Chờ xác nhận" },
  { key: "CONFIRMED", icon: "✅", label: "Đã xác nhận" },
  { key: "PREPARING", icon: "👨‍🍳", label: "Đang chuẩn bị" },
  { key: "READY_FOR_PICKUP", icon: "📦", label: "Sẵn sàng" },
  { key: "READY", icon: "📦", label: "Sẵn sàng" },
  { key: "OUT_FOR_DELIVERY", icon: "🛵", label: "Đang giao" },
  { key: "DELIVERED", icon: "🏠", label: "Đã giao" },
  { key: "CANCELLED_NO_DRIVER", icon: "🛑", label: "Không có tài xế" },
  { key: "DELIVERY_FAILED", icon: "❌", label: "Giao hàng thất bại" },
];

/** Các bước hiển thị dạng thanh ngang (không trùng trạng thái). */
const PROGRESS_STEPS = [
  { key: "PENDING", icon: "📦", label: "Chờ xác nhận" },
  { key: "CONFIRMED", icon: "✅", label: "Đã xác nhận" },
  { key: "PREPARING", icon: "👨‍🍳", label: "Đang chuẩn bị" },
  { key: "READY_FOR_PICKUP", icon: "📦", label: "Sẵn sàng" },
  { key: "OUT_FOR_DELIVERY", icon: "🛵", label: "Đang giao" },
  { key: "DELIVERED", icon: "🏠", label: "Đã giao" },
];

const STATUS_COLORS: Record<string, string> = {
  PENDING: "bg-yellow-50 border-yellow-200 text-yellow-700",
  CONFIRMED: "bg-blue-50 border-blue-200 text-blue-700",
  PREPARING: "bg-blue-50 border-blue-200 text-blue-700",
  READY_FOR_PICKUP: "bg-green-50 border-green-200 text-green-700",
  OUT_FOR_DELIVERY: "bg-purple-50 border-purple-200 text-purple-700",
  DELIVERED: "bg-green-50 border-green-200 text-green-700",
  CANCELLED: "bg-red-50 border-red-200 text-red-700",
  CANCELLED_NO_DRIVER: "bg-red-50 border-red-200 text-red-700",
  DELIVERY_FAILED: "bg-red-50 border-red-200 text-red-700",
  REJECTED: "bg-red-50 border-red-200 text-red-700",
};

/** Gợi ý đánh giá tích cực cho khách. */
const POSITIVE_PHRASES = [
  "Đồ ăn ngon 😋",
  "Giao hàng nhanh ⚡",
  "Đóng gói cẩn thận 📦",
  "Nhà hàng phục vụ tốt 👍",
  "Tài xế thân thiện 🤝",
];

/** Gợi ý đánh giá tích cực cho tài xế. */
const DRIVER_POSITIVE_PHRASES = [
  "Tài xế thân thiện 🤝",
  "Giao hàng nhanh ⚡",
  "Lái xe an toàn 🛵",
  "Gọi điện chu đáo 📞",
  "Rất nhiệt tình 👍",
];

const COMPLAINT_CATEGORIES: Record<string, string> = {
  ORDER_QUALITY: "Chất lượng món",
  MISSING_ITEM: "Thiếu món",
  WRONG_ITEM: "Sai món",
  FOOD_SAFETY: "An toàn thực phẩm",
  DELIVERY_LATE: "Giao trễ",
  NOT_RECEIVED: "Chưa nhận hàng",
  DRIVER_BEHAVIOR: "Thái độ tài xế",
  MERCHANT_BEHAVIOR: "Thái độ nhà hàng",
  DAMAGED_ITEM: "Hàng hư hỏng",
  UNAUTHORIZED_CANCEL: "Hủy đơn trái phép",
  OTHER: "Khác",
};

// Lý do khiếu nại theo từng đối tượng (nhà hàng / tài xế)
const COMPLAINT_REASONS_BY_PARTY: Record<"MERCHANT" | "DRIVER", string[]> = {
  MERCHANT: [
    "ORDER_QUALITY",
    "MISSING_ITEM",
    "WRONG_ITEM",
    "FOOD_SAFETY",
    "MERCHANT_BEHAVIOR",
    "DAMAGED_ITEM",
  ],
  DRIVER: [
    "DELIVERY_LATE",
    "NOT_RECEIVED",
    "DRIVER_BEHAVIOR",
    "DAMAGED_ITEM",
    "UNAUTHORIZED_CANCEL",
  ],
};

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  if (typeof v === "string") {
    const parsed = parseFloat(v);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { isAuthenticated, user, token } = useAuthStore();
  const [order, setOrder] = useState<any>(null);
  const [changeRequests, setChangeRequests] = useState<any[]>([]);
  const [merchant, setMerchant] = useState<any>(null);
  const [dispatch, setDispatch] = useState<any>(null);
  const [dispatchLocation, setDispatchLocation] = useState<any>(null);
  const [trackingRoute, setTrackingRoute] = useState<RouteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [reordering, setReordering] = useState(false);
  const [reorderMsg, setReorderMsg] = useState("");

  // Review state
  const [existingReview, setExistingReview] = useState<any>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewStatus, setReviewStatus] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewImages, setReviewImages] = useState<string[]>([]);
  const [uploadingImages, setUploadingImages] = useState(false);

  // Driver info + rating
  const [driverProfile, setDriverProfile] = useState<any>(null);
  const [driverRating, setDriverRating] = useState(5);
  const [driverComment, setDriverComment] = useState("");

  // Cancel order
  const [cancelling, setCancelling] = useState(false);
  const [cancelStatus, setCancelStatus] = useState("");

  // Chat with driver
  const [chatOpen, setChatOpen] = useState(false);
  const [chatConversationId, setChatConversationId] = useState<string | null>(
    null,
  );

  // Tự xác định (hoặc tạo) hội thoại ngay khi có tài xế, để đếm tin nhắn chưa
  // đọc ngay cả khi khách chưa mở khung chat. Bỏ qua đơn đã kết thúc.
  useEffect(() => {
    if (!order || !user?.id || !driverProfile?.userId) return;
    const terminal =
      order.status === "DELIVERED" ||
      order.status === "CANCELLED" ||
      order.status === "REJECTED" ||
      order.status === "CANCELLED_NO_DRIVER" ||
      order.status === "DELIVERY_FAILED";
    if (terminal) return;

    let cancelled = false;
    (async () => {
      try {
        const res: any = await chatApi.getOrCreateConversation({
          orderId: order.id,
          consumerUserId: user.id,
          driverUserId: driverProfile.userId,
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
  }, [order?.id, user?.id, driverProfile?.userId]);

  const chatUnread = useChatUnread(chatConversationId, user?.id, chatOpen);

  // Khiếu nại giao thất bại (bị tài xế khiếu nại)
  const [deliveryCase, setDeliveryCase] = useState<any>(null);
  const [respondText, setRespondText] = useState("");
  const [respondImages, setRespondImages] = useState<string[]>([]);
  const [respondBusy, setRespondBusy] = useState(false);
  const [respondMsg, setRespondMsg] = useState("");

  async function uploadRespondImage(e: any) {
    const files = Array.from(e.target.files || []) as File[];
    if (!files.length) return;
    try {
      for (const file of files) {
        const res: any = await uploadApi.uploadImage(file, "complaints");
        const url = res?.data?.url || res?.url;
        if (url) setRespondImages((prev) => [...prev, url]);
      }
    } catch {
      setRespondMsg("❌ Tải ảnh thất bại");
    } finally {
      e.target.value = "";
    }
  }

  async function handleConfirmCase() {
    if (!deliveryCase) return;
    setRespondBusy(true);
    setRespondMsg("");
    try {
      const res: any = await resolutionApi.confirm(deliveryCase.id, {
        actorId: order.consumerId,
      });
      setDeliveryCase(res?.data ?? res ?? deliveryCase);
      setRespondMsg("✅ Đã xác nhận, đơn được chốt lỗi khách hàng");
    } catch (err: any) {
      setRespondMsg(`❌ ${err?.message || "Không thể xác nhận"}`);
    } finally {
      setRespondBusy(false);
    }
  }

  async function handleRespondCase() {
    if (!deliveryCase || !respondText.trim()) {
      setRespondMsg("Vui lòng nhập nội dung phản hồi");
      return;
    }
    setRespondBusy(true);
    setRespondMsg("");
    try {
      const res: any = await resolutionApi.respond(deliveryCase.id, {
        text: respondText.trim(),
        evidence: respondImages.length ? respondImages : undefined,
        actorId: order.consumerId,
      });
      setDeliveryCase(res?.data ?? res ?? deliveryCase);
      setRespondMsg("✅ Đã gửi phản hồi, chờ admin xử lý");
    } catch (err: any) {
      setRespondMsg(`❌ ${err?.message || "Không thể gửi phản hồi"}`);
    } finally {
      setRespondBusy(false);
    }
  }

  // Khiếu nại đơn hàng (tạo case mới từ chi tiết đơn)
  const [complaintOpen, setComplaintOpen] = useState(false);
  const [complaintCategory, setComplaintCategory] = useState("ORDER_QUALITY");
  const [complaintRespondentType, setComplaintRespondentType] = useState<
    "MERCHANT" | "DRIVER"
  >("MERCHANT");
  const [complaintSubject, setComplaintSubject] = useState("");
  const [complaintDesc, setComplaintDesc] = useState("");
  const [complaintEvidence, setComplaintEvidence] = useState<string[]>([]);
  const [complaintBusy, setComplaintBusy] = useState(false);
  const [complaintMsg, setComplaintMsg] = useState("");
  /** Ảnh bằng chứng đang xem lớn (bấm vào ảnh để mở). */
  const [zoomItem, setZoomItem] = useState<{
    url: string;
    label: string;
  } | null>(null);

  function selectComplaintRespondent(type: "MERCHANT" | "DRIVER") {
    setComplaintRespondentType(type);
    const reasons = COMPLAINT_REASONS_BY_PARTY[type] ?? [];
    setComplaintCategory(reasons[0] ?? "ORDER_QUALITY");
  }

  async function uploadComplaintImage(e: any) {
    const files = Array.from(e.target.files || []) as File[];
    if (!files.length) return;
    try {
      for (const file of files) {
        const res: any = await uploadApi.uploadImage(file, "complaints");
        const url = res?.data?.url || res?.url;
        if (url) setComplaintEvidence((prev) => [...prev, url]);
      }
    } catch {
      setComplaintMsg("❌ Tải ảnh thất bại");
    } finally {
      e.target.value = "";
    }
  }

  async function submitComplaint() {
    if (!order) return;
    const respondentId =
      complaintRespondentType === "MERCHANT"
        ? order.merchantId
        : order.driverId;
    if (!respondentId) {
      setComplaintMsg("❌ Không tìm thấy đối tượng khiếu nại");
      return;
    }
    if (!complaintDesc.trim()) {
      setComplaintMsg("❌ Vui lòng mô tả sự việc");
      return;
    }
    setComplaintBusy(true);
    setComplaintMsg("");
    try {
      await resolutionApi.createCase({
        type: "COMPLAINT",
        category: complaintCategory,
        orderId: order.id,
        // Phải gửi consumerId (id hồ sơ consumer), không để backend fallback về
        // userId: trang /complaints lọc theo consumerId nên nếu lưu userId thì
        // khách không thấy khiếu nại của mình (admin vẫn thấy vì không lọc).
        reporterId: order.consumerId || undefined,
        respondentId,
        respondentType: complaintRespondentType,
        subject: complaintSubject.trim() || complaintCategory,
        description: complaintDesc.trim(),
        evidence: complaintEvidence.length ? complaintEvidence : undefined,
      });
      setComplaintMsg("✅ Đã gửi khiếu nại");
      setComplaintOpen(false);
      setComplaintDesc("");
      setComplaintSubject("");
      setComplaintEvidence([]);
    } catch (err: any) {
      setComplaintMsg(`❌ ${err?.message || "Không thể gửi khiếu nại"}`);
    } finally {
      setComplaintBusy(false);
    }
  }

  useEffect(() => {
    if (!isAuthenticated) {
      router.push("/login");
      return;
    }
    const refresh = async () => {
      try {
        const o = await orderApi.getById(id);
        const dRes = await dispatchApi.getByOrder(id).catch(() => null);
        const d = (dRes as any)?.data ?? null;
        setOrder(o);
        setDispatch(d);

        try {
          const changes = await orderApi.listChangeRequests(id);
          setChangeRequests(Array.isArray(changes) ? changes : []);
        } catch {
          setChangeRequests([]);
        }

        // Khi đơn giao thất bại: lấy case khiếu nại của đơn này
        if (o?.status === "DELIVERY_FAILED") {
          const cRes: any = await resolutionApi
            .listCases({ orderId: o.id, take: 5 })
            .catch(() => null);
          const list = cRes?.data ?? [];
          setDeliveryCase(list[0] ?? null);
        }

        // Lấy thông tin nhà hàng (tên, ảnh, đánh giá)
        if (o?.merchantId) {
          const mRes = await merchantApi
            .getById(o.merchantId)
            .catch(() => null);
          setMerchant((mRes as any)?.data ?? mRes ?? null);
        }

        // Lấy thông tin tài xế (tên, ảnh, biển số, số sao) khi đơn đã có tài xế
        const driverId = o?.driverId || d?.driverId;
        if (driverId) {
          const pRes = await driverApi
            .getPublicProfile(driverId)
            .catch(() => null);
          const p = (pRes as any)?.data ?? null;
          if (p) setDriverProfile(p);
        }

        if (d?.id) {
          const locRes = await dispatchApi.getLocation(d.id).catch(() => null);
          const loc = (locRes as any)?.data ?? null;
          setDispatchLocation(loc);

          // Vẽ tuyến đường thực tế (OSRM) giống app tài xế
          const driverLat = toNum(
            loc?.driverLatitude ?? loc?.merchantLatitude,
            Number.NaN,
          );
          const driverLng = toNum(
            loc?.driverLongitude ?? loc?.merchantLongitude,
            Number.NaN,
          );
          const customerLat = toNum(
            loc?.deliveryLatitude ?? o?.deliveryLatitude,
            Number.NaN,
          );
          const customerLng = toNum(
            loc?.deliveryLongitude ?? o?.deliveryLongitude,
            Number.NaN,
          );
          if (
            !Number.isNaN(driverLat) &&
            !Number.isNaN(driverLng) &&
            !Number.isNaN(customerLat) &&
            !Number.isNaN(customerLng)
          ) {
            const r = await fetchRoute(
              { latitude: driverLat, longitude: driverLng },
              { latitude: customerLat, longitude: customerLng },
            );
            setTrackingRoute(r);
          } else {
            setTrackingRoute(null);
          }
        } else {
          setDispatchLocation(null);
          setTrackingRoute(null);
        }
      } catch {}
    };

    const poll = setInterval(refresh, 5000);
    (async () => {
      await refresh();
      setLoading(false);
    })();
    return () => clearInterval(poll);
  }, [id, isAuthenticated, router]);

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const r: any = await reviewApi.getByOrder(id);
        setExistingReview(r?.data ?? null);
      } catch {
        /* ignore */
      }
    })();
  }, [id]);

  // GPS realtime của tài xế: WS `/tracking` đẩy toạ độ ngay khi tài xế di
  // chuyển, thay vì chờ vòng poll HTTP 5 giây. Poll vẫn chạy song song nên tự
  // phục hồi khi WS lỗi/mất kết nối.
  useEffect(() => {
    if (!isAuthenticated || !id) return;

    trackingSocketClient.connect(token ?? undefined);

    const subscribe = () => {
      trackingSocketClient.emit("tracking:subscribe", { orderId: id });
    };
    if (trackingSocketClient.isConnected()) subscribe();

    const offConnected = trackingSocketClient.on("connect", subscribe);
    const offUpdate = trackingSocketClient.on(
      "tracking:update",
      (raw: unknown) => {
        const update = raw as TrackingUpdate;
        if (!update || update.orderId !== id) return;
        if (
          !Number.isFinite(update.latitude) ||
          !Number.isFinite(update.longitude)
        ) {
          return;
        }
        setDispatchLocation((prev: any) => ({
          ...(prev ?? {}),
          driverLatitude: update.latitude,
          driverLongitude: update.longitude,
        }));
      },
    );

    return () => {
      offConnected();
      offUpdate();
      trackingSocketClient.emit("tracking:unsubscribe", { orderId: id });
    };
  }, [id, isAuthenticated, token]);

  async function submitReview() {
    if (!order) return;
    setSubmittingReview(true);
    setReviewStatus("");
    try {
      const driverId = order.driverId || driverProfile?.id;
      const created: any = await reviewApi.create({
        orderId: order.id,
        consumerId: order.consumerId,
        merchantId: order.merchantId,
        rating: reviewRating,
        comment: reviewComment.trim() || undefined,
        images: reviewImages.length ? reviewImages : undefined,
        ...(driverId
          ? {
              driverId,
              driverRating,
              driverComment: driverComment.trim() || undefined,
            }
          : {}),
      });
      setExistingReview(
        created?.data ?? {
          rating: reviewRating,
          comment: reviewComment.trim(),
          images: reviewImages,
        },
      );
      setReviewStatus("✅ Đã gửi đánh giá");
    } catch (err: any) {
      setReviewStatus(`❌ ${err?.message || "Gửi đánh giá thất bại"}`);
    } finally {
      setSubmittingReview(false);
    }
  }

  async function handleReviewImageUpload(e: any) {
    const files = Array.from(e.target.files || []) as File[];
    if (!files.length) return;
    setUploadingImages(true);
    setReviewStatus("");
    const urls: string[] = [];
    try {
      for (const file of files) {
        const res: any = await uploadApi.uploadImage(file, "reviews");
        urls.push(res.data.url);
      }
      setReviewImages((prev) => [...prev, ...urls].slice(0, 6));
    } catch (err: any) {
      setReviewStatus(`❌ ${err?.message || "Tải ảnh thất bại"}`);
    } finally {
      setUploadingImages(false);
      e.target.value = "";
    }
  }

  function removeReviewImage(url: string) {
    setReviewImages((prev) => prev.filter((u) => u !== url));
  }

  function appendPhrase(phrase: string) {
    setReviewComment((prev) => (prev ? `${prev} ${phrase}` : phrase));
  }

  function appendDriverPhrase(phrase: string) {
    setDriverComment((prev) => (prev ? `${prev} ${phrase}` : phrase));
  }

  async function handleReorder() {
    if (!order) return;
    setReordering(true);
    setReorderMsg("");
    try {
      const result = await reorderOrder(order);
      if (result.ok) {
        setReorderMsg(
          result.skipped > 0
            ? `✅ Đã thêm ${result.added} món vào giỏ (bỏ qua ${result.skipped} món không còn bán)`
            : `✅ Đã thêm ${result.added} món vào giỏ hàng`,
        );
        router.push("/cart");
      } else {
        setReorderMsg(result.error || "Không có món nào còn bán để đặt lại");
      }
    } finally {
      setReordering(false);
    }
  }

  async function openChatWithDriver() {
    if (!order || !user?.id || !driverProfile?.userId) return;
    try {
      const res: any = await chatApi.getOrCreateConversation({
        orderId: order.id,
        consumerUserId: user.id,
        driverUserId: driverProfile.userId,
      });
      const conv = res?.data || res;
      if (conv?.id) {
        setChatConversationId(conv.id);
        setChatOpen(true);
      }
    } catch {
      /* ignore */
    }
  }

  async function handleCancel() {
    if (!order) return;
    const reason = window.prompt("Lý do hủy đơn:", "Tôi muốn hủy đơn");
    if (reason === null) return;
    if (!reason.trim()) {
      alert("Vui lòng nhập lý do hủy đơn");
      return;
    }
    setCancelling(true);
    setCancelStatus("");
    try {
      const updated = await orderApi.cancel(order.id, {
        reason: reason.trim(),
      });
      setOrder(updated);
      setCancelStatus("✅ Đã hủy đơn");
    } catch (err: any) {
      setCancelStatus(`❌ ${err?.message || "Không thể hủy đơn"}`);
    } finally {
      setCancelling(false);
    }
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

  const currentStepIdx = PROGRESS_STEPS.findIndex(
    (s) =>
      s.key === order.status ||
      (order.status === "READY" && s.key === "READY_FOR_PICKUP"),
  );
  const isCancelled =
    order.status === "CANCELLED" ||
    order.status === "REJECTED" ||
    order.status === "CANCELLED_NO_DRIVER";
  const isDelivered = order.status === "DELIVERED";

  // Theo dõi tài xế trên bản đồ khi đang giao
  const isTrackingDelivery =
    !isDelivered &&
    !isCancelled &&
    (order.status === "OUT_FOR_DELIVERY" ||
      dispatch?.status === "PICKED_UP" ||
      dispatch?.status === "DELIVERING");

  const trackingDriverLat = toNum(
    dispatchLocation?.driverLatitude ?? dispatchLocation?.merchantLatitude,
    Number.NaN,
  );
  const trackingDriverLng = toNum(
    dispatchLocation?.driverLongitude ?? dispatchLocation?.merchantLongitude,
    Number.NaN,
  );
  const trackingCustomerLat = toNum(
    dispatchLocation?.deliveryLatitude ?? order?.deliveryLatitude,
    Number.NaN,
  );
  const trackingCustomerLng = toNum(
    dispatchLocation?.deliveryLongitude ?? order?.deliveryLongitude,
    Number.NaN,
  );

  const trackingMarkers: any[] = [];
  if (!Number.isNaN(trackingDriverLat) && !Number.isNaN(trackingDriverLng)) {
    trackingMarkers.push({
      latitude: trackingDriverLat,
      longitude: trackingDriverLng,
      emoji: "🛵",
      label: "🛵 Tài xế",
    });
  }
  if (
    !Number.isNaN(trackingCustomerLat) &&
    !Number.isNaN(trackingCustomerLng)
  ) {
    trackingMarkers.push({
      latitude: trackingCustomerLat,
      longitude: trackingCustomerLng,
      emoji: "🏠",
      label: "🏠 Khách hàng",
    });
  }

  return (
    <ConsumerShell
      title={`Đơn #${order.id?.slice(0, 8)}`}
      backHref="/dashboard"
    >
      {/* Status Banner */}
      <div
        className={`rounded-2xl p-6 text-center border ${STATUS_COLORS[order.status] || STATUS_COLORS.PENDING}`}
      >
        <p className="text-4xl mb-2">
          {isDelivered ? "🎉" : isCancelled ? "❌" : "🔄"}
        </p>
        <p className="text-xl font-bold">
          {STEPS.find((s) => s.key === order.status)?.icon}{" "}
          {STEPS.find((s) => s.key === order.status)?.label}
        </p>
        <p className="text-sm mt-1 opacity-70">
          {isDelivered
            ? "Đơn hàng đã giao thành công!"
            : order.status === "CANCELLED_NO_DRIVER"
              ? "Không có tài xế nhận đơn. Bạn có thể đặt lại vào lúc khác."
              : order.status === "DELIVERY_FAILED"
                ? "Giao hàng thất bại. Vui lòng kiểm tra thông báo để biết chi tiết."
                : isCancelled
                  ? "Đơn hàng đã bị hủy"
                  : "Đơn hàng đang được xử lý. Tự động cập nhật mỗi 5s."}
        </p>
      </div>

      {/* Ảnh tài xế chụp món ăn lúc giao — bằng chứng đối chiếu khi khiếu nại */}
      {isDelivered && order.deliveryProofPhotoUrl && (
        <div className="bg-white rounded-2xl shadow-sm p-4 space-y-2">
          <p className="text-sm font-bold text-[#1a1a2e]">
            📷 Ảnh xác nhận giao hàng
          </p>
          <p className="text-xs text-gray-500">
            Tài xế đã chụp ảnh món ăn lúc giao đến tay bạn. Bấm vào ảnh để xem
            kích thước lớn.
          </p>
          <button
            type="button"
            onClick={() =>
              setZoomItem({
                url: order.deliveryProofPhotoUrl,
                label: "Ảnh xác nhận giao hàng của tài xế",
              })
            }
            title="Bấm để xem lớn"
            className="block w-full overflow-hidden rounded-xl border border-gray-200 bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b35]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={order.deliveryProofPhotoUrl}
              alt="Ảnh xác nhận giao hàng"
              className="mx-auto max-h-[26rem] w-full object-contain transition hover:opacity-95 sm:max-h-[30rem]"
            />
          </button>
        </div>
      )}

      {/* Khiếu nại giao thất bại (bị tài xế khiếu nại) */}
      {order.status === "DELIVERY_FAILED" && deliveryCase && (
        <div className="bg-white rounded-2xl shadow-sm p-4 border border-amber-100 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-[#1a1a2e]">⚠️ Bạn bị khiếu nại</h3>
            <span className="text-xs px-2 py-1 rounded-full bg-gray-100 text-gray-600">
              {deliveryCase.status}
            </span>
          </div>
          <p className="text-sm font-semibold text-gray-800">
            {deliveryCase.subject}
          </p>
          <p className="text-sm text-gray-500">{deliveryCase.description}</p>
          {deliveryCase.evidence?.length > 0 && (
            <div className="space-y-1">
              <div className="flex gap-2 flex-wrap">
                {deliveryCase.evidence.map((url: string, i: number) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() =>
                      setZoomItem({
                        url,
                        label: `Bằng chứng tài xế gửi · ảnh ${i + 1}`,
                      })
                    }
                    title="Bấm để xem lớn"
                    className="overflow-hidden rounded-xl border border-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b35]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={url}
                      alt={`Bằng chứng tài xế ${i + 1}`}
                      className="h-32 w-32 object-cover transition hover:opacity-90"
                    />
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-gray-400">
                Bấm vào ảnh để xem kích thước lớn.
              </p>
            </div>
          )}

          {deliveryCase.status === "OPEN" && (
            <div className="space-y-2 pt-1">
              <textarea
                value={respondText}
                onChange={(e) => setRespondText(e.target.value)}
                placeholder="Mô tả sự việc của bạn..."
                className="w-full border border-gray-200 rounded-xl p-3 text-sm"
                rows={3}
              />
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={uploadRespondImage}
                className="text-xs text-gray-500 file:mr-2 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-1.5"
              />
              {respondImages.length > 0 && (
                <div className="flex gap-2 flex-wrap">
                  {respondImages.map((url, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() =>
                        setZoomItem({
                          url,
                          label: `Ảnh phản hồi của bạn · ảnh ${i + 1}`,
                        })
                      }
                      title="Bấm để xem lớn"
                      className="overflow-hidden rounded-xl border border-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={`Phản hồi ${i + 1}`}
                        className="h-28 w-28 object-cover transition hover:opacity-90"
                      />
                    </button>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <button
                  onClick={handleRespondCase}
                  disabled={respondBusy}
                  className="flex-1 bg-blue-500 text-white py-2.5 rounded-xl font-semibold disabled:opacity-50"
                >
                  {respondBusy ? "Đang gửi..." : "Phản hồi"}
                </button>
                <button
                  onClick={handleConfirmCase}
                  disabled={respondBusy}
                  className="flex-1 bg-green-500 text-white py-2.5 rounded-xl font-semibold disabled:opacity-50"
                >
                  Xác nhận
                </button>
              </div>
            </div>
          )}
          {respondMsg && (
            <p
              className={`text-sm font-medium ${respondMsg.startsWith("✅") ? "text-green-600" : "text-red-600"}`}
            >
              {respondMsg}
            </p>
          )}
        </div>
      )}

      {/* Nhà hàng của đơn */}
      {merchant && (
        <Link
          href={`/restaurants/${merchant.id}`}
          className="block bg-white rounded-2xl shadow-sm p-4 hover:shadow-md transition"
        >
          <div className="flex items-center gap-4">
            {merchant.logoUrl || merchant.coverImageUrl ? (
              <img
                src={merchant.logoUrl || merchant.coverImageUrl}
                alt={merchant.name}
                className="w-14 h-14 rounded-xl object-cover border border-gray-100 bg-gray-50"
              />
            ) : (
              <div className="w-14 h-14 rounded-xl bg-[#fff7ed] flex items-center justify-center text-2xl">
                🏪
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-gray-800 truncate">
                {merchant.name}
              </p>
              <p className="text-sm text-gray-500 flex items-center gap-1">
                <span className="text-yellow-500">⭐</span>{" "}
                {Number(merchant.rating || 0).toFixed(1)}
                {merchant.totalRatings
                  ? ` (${merchant.totalRatings} đánh giá)`
                  : ""}
              </p>
            </div>
            <span className="text-[#ff6b35] font-semibold text-sm shrink-0">
              Xem ›
            </span>
          </div>
        </Link>
      )}

      {/* Real-time tài xế (theo dispatch) */}
      {!isDelivered &&
        !isCancelled &&
        (order.status === "READY_FOR_PICKUP" ||
          order.status === "OUT_FOR_DELIVERY") && (
          <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4 flex items-start gap-3">
            <span className="text-2xl">
              {DRIVER_STATUS_LABELS[dispatch?.status]?.icon ?? "🛵"}
            </span>
            <div>
              <p className="font-bold text-[#1a1a2e] text-sm">
                {DRIVER_STATUS_LABELS[dispatch?.status]?.text ??
                  "Đang tìm tài xế..."}
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                {dispatch?.status === "DELIVERING" ||
                dispatch?.status === "PICKED_UP"
                  ? "Tài xế đã nhận món và đang trên đường tới bạn."
                  : dispatch?.status === "DRIVER_ARRIVED"
                    ? "Tài xế đang chờ nhà hàng bàn giao món."
                    : dispatch?.status === "DRIVER_ACCEPTED"
                      ? "Tài xế đang trên đường đến nhà hàng."
                      : "Trạng thái tự động cập nhật mỗi 5 giây."}
              </p>
            </div>
          </div>
        )}

      {/* Thông tin tài xế giao hàng */}
      {driverProfile && (
        <div className="bg-white rounded-2xl shadow-sm p-5">
          <h3 className="font-bold text-[#1a1a2e] mb-3">🛵 Tài xế giao hàng</h3>
          <div className="flex items-center gap-4">
            {driverProfile.avatar ? (
              <img
                src={driverProfile.avatar}
                alt={driverProfile.fullName}
                className="w-14 h-14 rounded-full object-cover border border-gray-100 bg-gray-50"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-[#1a1a2e] text-white flex items-center justify-center text-xl font-bold">
                {driverProfile.fullName?.charAt(0)?.toUpperCase() || "🧑"}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-gray-800">
                {driverProfile.fullName || "Tài xế"}
              </p>
              <p className="text-sm text-gray-500">
                🏍️ Biển số: {driverProfile.vehicleRegistrationNumber || "—"}
              </p>
              <p className="text-sm text-gray-500">
                ⭐ {Number(driverProfile.rating || 0).toFixed(1)}
                {driverProfile.totalRatings
                  ? ` (${driverProfile.totalRatings} đánh giá)`
                  : ""}
              </p>
            </div>
            <button
              onClick={openChatWithDriver}
              className="relative ml-auto w-11 h-11 rounded-full bg-[#ff6b35]/10 text-[#ff6b35] flex items-center justify-center text-xl shrink-0 hover:bg-[#ff6b35]/20 transition"
              title="Nhắn tin với tài xế"
            >
              💬
              {chatUnread > 0 && (
                <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center">
                  {chatUnread > 9 ? "9+" : chatUnread}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Bản đồ theo dõi tài xế */}
      {isTrackingDelivery && trackingMarkers.length > 0 && (
        <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <p className="font-bold text-[#1a1a2e] text-sm">
              🗺️ Theo dõi tài xế giao hàng
            </p>
            <span className="text-xs text-gray-400">
              {trackingRoute
                ? `${trackingRoute.distanceKm < 1 ? `${Math.round(trackingRoute.distanceKm * 1000)}m` : `${trackingRoute.distanceKm.toFixed(1)}km`} · ~${trackingRoute.durationMin} phút`
                : "Cập nhật 5s"}
            </span>
          </div>
          <TrackingMap
            locations={trackingMarkers}
            route={trackingRoute?.points}
            height="260px"
            zoom={14}
            className="border-0 rounded-none"
          />
        </div>
      )}

      {/* Progress Tracker */}
      {!isCancelled && (
        <div className="bg-white rounded-2xl shadow-sm p-5">
          <h3 className="font-bold text-[#1a1a2e] mb-4">
            📋 Tiến trình đơn hàng
          </h3>
          <div className="flex items-start">
            {PROGRESS_STEPS.map((step, idx) => {
              const isDone = idx <= currentStepIdx;
              const isCurrent = idx === currentStepIdx;
              return (
                <div
                  key={step.key}
                  className="flex-1 flex flex-col items-center text-center relative"
                >
                  {idx < PROGRESS_STEPS.length - 1 && (
                    <div
                      className={`absolute top-4 left-1/2 w-full h-0.5 ${
                        idx < currentStepIdx ? "bg-[#ff6b35]" : "bg-gray-200"
                      }`}
                    />
                  )}
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-sm z-10 ${
                      isDone
                        ? "bg-[#ff6b35] text-white"
                        : "bg-gray-100 text-gray-400"
                    } ${isCurrent ? "ring-4 ring-orange-200" : ""}`}
                  >
                    {step.icon}
                  </div>
                  <span
                    className={`text-[10px] mt-1 leading-tight ${
                      isDone || isCurrent
                        ? "text-[#1a1a2e] font-semibold"
                        : "text-gray-400"
                    }`}
                  >
                    {step.label}
                  </span>
                  <span className="text-[9px] text-gray-400">
                    {isDelivered
                      ? "✅"
                      : isCurrent && !isDelivered
                        ? "Đang xử lý..."
                        : isDone
                          ? "✅"
                          : ""}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Yêu cầu chỉnh sửa đơn đang chờ khách xác nhận */}
      {(() => {
        const pending = changeRequests.find(
          (request) =>
            request.status === "PENDING" ||
            request.status === "AWAITING_PAYMENT",
        );
        if (!pending) return null;
        return (
          <OrderChangeRequestCard
            key={pending.id}
            request={pending}
            onChange={async () => {
              try {
                const [freshOrder, list] = await Promise.all([
                  orderApi.getById(id),
                  orderApi.listChangeRequests(id),
                ]);
                setOrder(freshOrder);
                setChangeRequests(Array.isArray(list) ? list : []);
              } catch {
                /* non-fatal */
              }
            }}
          />
        );
      })()}

      {/* Items */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <h3 className="font-bold text-[#1a1a2e] mb-3">🛒 Món đã đặt</h3>
        <div className="space-y-2">
          {order.items?.map((item: any, i: number) => (
            <div key={i} className="flex justify-between text-sm">
              <span className="text-gray-700">
                {item.quantity}x {item.name}
                {item.originalPrice != null &&
                  Number(item.originalPrice) > Number(item.unitPrice) && (
                    <span className="ml-1.5 text-[10px] bg-red-500 text-white px-1.5 py-0.5 rounded-full font-semibold">
                      🔥 Flash Sale
                    </span>
                  )}
              </span>
              <span className="text-gray-600 font-medium">
                {((item.unitPrice || 0) * item.quantity).toLocaleString(
                  "vi-VN",
                )}
                ₫
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Delivery Info */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <h3 className="font-bold text-[#1a1a2e] mb-3">📍 Giao hàng</h3>
        <p className="text-sm text-gray-600">{order.deliveryAddress}</p>
        {order.notes && (
          <p className="text-xs text-gray-400 mt-2 bg-gray-50 rounded-lg px-3 py-1.5 inline-block">
            📝 {order.notes}
          </p>
        )}
      </div>

      {/* Payment Summary */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <h3 className="font-bold text-[#1a1a2e] mb-3">💰 Thanh toán</h3>
        <div className="flex items-center gap-2 mb-3">
          <span
            className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              order.paymentMethod === "CREDIT_CARD"
                ? "bg-purple-100 text-purple-700"
                : "bg-green-100 text-green-700"
            }`}
          >
            {order.paymentMethod === "CREDIT_CARD"
              ? "💳 Thẻ"
              : order.paymentMethod === "CASH"
                ? "💵 Tiền mặt"
                : order.paymentMethod || "💵 Tiền mặt"}
          </span>
        </div>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between text-gray-600">
            <span>Tạm tính</span>
            <span className="font-medium">
              {Math.max(
                0,
                toNum(order.totalAmount) -
                  toNum(order.deliveryFee) -
                  toNum(order.serviceFee) +
                  toNum(order.discount),
              ).toLocaleString("vi-VN")}
              ₫
            </span>
          </div>
          <div className="flex justify-between text-gray-600">
            <span>
              Phí giao hàng
              {order.deliveryOption && order.deliveryOption !== "FAST" && (
                <span
                  className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${deliveryOptionMeta(order.deliveryOption).badgeClass}`}
                >
                  {deliveryOptionMeta(order.deliveryOption).icon}{" "}
                  {deliveryOptionMeta(order.deliveryOption).label}
                </span>
              )}
            </span>
            <span className="font-medium">
              {toNum(order.deliveryFee).toLocaleString("vi-VN")}₫
            </span>
          </div>
          <div className="border-t pt-2 mt-1 flex justify-between font-bold">
            <span>Tổng cộng</span>
            <span className="text-[#ff6b35] text-lg">
              {toNum(order.totalAmount).toLocaleString("vi-VN")}₫
            </span>
          </div>
        </div>
      </div>

      {isDelivered && (
        <div className="bg-white rounded-2xl shadow-sm p-5">
          <h3 className="font-bold text-[#1a1a2e] mb-3">
            ⭐ Đánh giá đơn hàng
          </h3>
          {existingReview ? (
            <div className="text-sm">
              <p className="text-yellow-500 mb-1">
                {"⭐".repeat(Math.max(0, Math.min(5, existingReview.rating)))}
              </p>
              {existingReview.comment && (
                <p className="text-gray-700">{existingReview.comment}</p>
              )}
              {existingReview.driverRating != null && (
                <div className="mt-2 border-t border-gray-100 pt-2">
                  <p className="text-gray-500 text-xs mb-1">🛵 Tài xế:</p>
                  <p className="text-yellow-500 mb-1">
                    {"⭐".repeat(
                      Math.max(0, Math.min(5, existingReview.driverRating)),
                    )}
                  </p>
                  {existingReview.driverComment && (
                    <p className="text-gray-700">
                      {existingReview.driverComment}
                    </p>
                  )}
                </div>
              )}
              {existingReview.images?.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {existingReview.images.map((img: string, i: number) => (
                    <img
                      key={i}
                      src={img}
                      alt={`Ảnh đánh giá ${i + 1}`}
                      className="w-20 h-20 object-cover rounded-lg border border-gray-100"
                    />
                  ))}
                </div>
              )}
              {existingReview.merchantReply && (
                <div className="mt-2 bg-[#fff7ed] rounded-xl p-3 text-sm">
                  <p className="font-semibold text-[#ff6b35] text-xs mb-1">
                    🏪 Phản hồi nhà hàng:
                  </p>
                  <p className="text-gray-700">
                    {existingReview.merchantReply}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div>
              {/* 🏪 Đánh giá nhà hàng */}
              <p className="text-sm font-semibold text-gray-700 mb-1">
                🏪 Đánh giá nhà hàng
              </p>
              <div className="flex items-center gap-1 mb-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    onClick={() => setReviewRating(n)}
                    className={`text-2xl ${n <= reviewRating ? "" : "opacity-30"}`}
                  >
                    ⭐
                  </button>
                ))}
              </div>
              {/* Gợi ý đánh giá tích cực */}
              <div className="flex flex-wrap gap-2 mb-2">
                {POSITIVE_PHRASES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => appendPhrase(p)}
                    className="text-xs px-2.5 py-1.5 rounded-full border border-gray-200 bg-gray-50 text-gray-600 hover:border-[#ff6b35] hover:text-[#ff6b35] transition"
                  >
                    {p}
                  </button>
                ))}
              </div>
              <textarea
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Chia sẻ trải nghiệm của bạn..."
                rows={3}
                className="w-full border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#ff6b35]"
              />
              {/* Ảnh đánh giá (chỉ cho nhà hàng) */}
              <div className="mt-3">
                <div className="flex flex-wrap gap-2 mb-2">
                  {reviewImages.map((img, i) => (
                    <div key={i} className="relative">
                      <img
                        src={img}
                        alt={`Ảnh ${i + 1}`}
                        className="w-20 h-20 object-cover rounded-lg border border-gray-100"
                      />
                      <button
                        type="button"
                        onClick={() => removeReviewImage(img)}
                        className="absolute -top-2 -right-2 bg-red-500 text-white w-5 h-5 rounded-full text-xs leading-5"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <label className="inline-block cursor-pointer text-sm text-[#ff6b35] border border-[#ff6b35] rounded-xl px-3 py-2 hover:bg-orange-50 transition">
                  📷 Thêm ảnh món ăn
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleReviewImageUpload}
                    disabled={uploadingImages}
                    className="hidden"
                  />
                </label>
                {uploadingImages && (
                  <span className="ml-2 text-sm text-gray-400">
                    Đang tải ảnh...
                  </span>
                )}
              </div>

              {/* 🛵 Đánh giá tài xế (không cần ảnh) */}
              {driverProfile && (
                <div className="mt-4 border-t border-gray-100 pt-3">
                  <p className="text-sm font-semibold text-gray-700 mb-1">
                    🛵 Đánh giá tài xế
                  </p>
                  <div className="flex items-center gap-1 mb-2">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setDriverRating(n)}
                        className={`text-2xl ${n <= driverRating ? "" : "opacity-30"}`}
                      >
                        ⭐
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 mb-2">
                    {DRIVER_POSITIVE_PHRASES.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => appendDriverPhrase(p)}
                        className="text-xs px-2.5 py-1.5 rounded-full border border-gray-200 bg-gray-50 text-gray-600 hover:border-[#ff6b35] hover:text-[#ff6b35] transition"
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <textarea
                    value={driverComment}
                    onChange={(e) => setDriverComment(e.target.value)}
                    placeholder="Nhận xét về tài xế..."
                    rows={2}
                    className="w-full border rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#ff6b35]"
                  />
                </div>
              )}

              <button
                onClick={submitReview}
                disabled={submittingReview}
                className="mt-3 bg-[#ff6b35] text-white px-5 py-2.5 rounded-xl font-semibold hover:bg-orange-600 transition disabled:opacity-50"
              >
                {submittingReview ? "Đang gửi..." : "Gửi đánh giá"}
              </button>
              {reviewStatus && (
                <p
                  className={`mt-2 text-sm font-medium ${reviewStatus.startsWith("✅") ? "text-green-600" : "text-red-600"}`}
                >
                  {reviewStatus}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <button
        onClick={handleReorder}
        disabled={reordering}
        className="w-full bg-white border-2 border-[#ff6b35] text-[#ff6b35] py-3.5 rounded-xl font-semibold hover:bg-orange-50 transition disabled:opacity-50"
      >
        {reordering ? "Đang thêm vào giỏ..." : "🔄 Đặt lại đơn này"}
      </button>
      {reorderMsg && (
        <p
          className={`text-sm font-medium text-center ${reorderMsg.startsWith("✅") ? "text-green-600" : "text-red-600"}`}
        >
          {reorderMsg}
        </p>
      )}

      <button
        onClick={() => {
          setComplaintMsg("");
          setComplaintOpen(true);
        }}
        className="w-full bg-white border-2 border-gray-300 text-gray-600 py-3.5 rounded-xl font-semibold hover:bg-gray-50 transition"
      >
        🛡️ Khiếu nại
      </button>

      <div className="flex gap-3">
        {(order.status === "PENDING" || order.status === "CONFIRMED") && (
          <button
            onClick={handleCancel}
            disabled={cancelling}
            className="flex-1 bg-red-500 text-white py-3.5 rounded-xl font-semibold hover:bg-red-600 transition disabled:opacity-50"
          >
            {cancelling ? "Đang hủy..." : "❌ Hủy đơn"}
          </button>
        )}
        <Link
          href="/dashboard"
          className="flex-1 text-center bg-[#ff6b35] text-white py-3.5 rounded-xl font-semibold hover:bg-orange-600 transition"
        >
          ← Về trang chủ
        </Link>
      </div>
      {cancelStatus && (
        <p
          className={`text-sm font-medium text-center ${cancelStatus.startsWith("✅") ? "text-green-600" : "text-red-600"}`}
        >
          {cancelStatus}
        </p>
      )}
      <ChatDrawer
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        conversationId={chatConversationId}
        myUserId={user?.id}
        counterpartName={driverProfile?.fullName || "Tài xế"}
        counterpartAvatar={driverProfile?.avatar}
      />

      {/* Modal khiếu nại đơn hàng */}
      {complaintOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 px-4"
          onClick={() => setComplaintOpen(false)}
        >
          <div
            className="bg-white w-full max-w-lg rounded-2xl p-5 space-y-3 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg">
                🛡️ Khiếu nại đơn #{order.id?.slice(0, 8)}
              </h3>
              <button
                onClick={() => setComplaintOpen(false)}
                className="text-gray-400 text-xl"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="text-xs text-gray-500">Loại khiếu nại</label>
              <select
                value={complaintCategory}
                onChange={(e) => setComplaintCategory(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm mt-1"
              >
                {(
                  COMPLAINT_REASONS_BY_PARTY[complaintRespondentType] ?? []
                ).map((k) => (
                  <option key={k} value={k}>
                    {COMPLAINT_CATEGORIES[k]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-gray-500">Khiếu nại với</label>
              <div className="flex gap-2 mt-1">
                <button
                  onClick={() => selectComplaintRespondent("MERCHANT")}
                  className={`flex-1 py-2 rounded-xl text-sm font-semibold border ${complaintRespondentType === "MERCHANT" ? "bg-[#ff6b35] text-white border-[#ff6b35]" : "border-gray-200 text-gray-600"}`}
                >
                  🏪 Nhà hàng
                </button>
                <button
                  onClick={() => selectComplaintRespondent("DRIVER")}
                  className={`flex-1 py-2 rounded-xl text-sm font-semibold border ${complaintRespondentType === "DRIVER" ? "bg-[#ff6b35] text-white border-[#ff6b35]" : "border-gray-200 text-gray-600"}`}
                >
                  🛵 Tài xế
                </button>
              </div>
            </div>

            <input
              value={complaintSubject}
              onChange={(e) => setComplaintSubject(e.target.value)}
              placeholder="Tiêu đề (tùy chọn)"
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm"
            />
            <textarea
              value={complaintDesc}
              onChange={(e) => setComplaintDesc(e.target.value)}
              placeholder="Mô tả sự việc..."
              rows={4}
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm"
            />

            <input
              type="file"
              accept="image/*"
              multiple
              onChange={uploadComplaintImage}
              className="text-xs text-gray-500 file:mr-2 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-1.5"
            />
            {complaintEvidence.length > 0 && (
              <div className="space-y-1">
                <div className="flex gap-2 flex-wrap">
                  {complaintEvidence.map((url, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() =>
                        setZoomItem({
                          url,
                          label: `Bằng chứng khiếu nại · ảnh ${i + 1}`,
                        })
                      }
                      title="Bấm để xem lớn"
                      className="overflow-hidden rounded-xl border border-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b35]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={`Bằng chứng ${i + 1}`}
                        className="h-28 w-28 object-cover transition hover:opacity-90"
                      />
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-gray-400">
                  Bấm vào ảnh để xem kích thước lớn.
                </p>
              </div>
            )}

            {complaintMsg && (
              <p
                className={`text-sm font-medium ${complaintMsg.startsWith("✅") ? "text-green-600" : "text-red-600"}`}
              >
                {complaintMsg}
              </p>
            )}

            <button
              onClick={submitComplaint}
              disabled={complaintBusy}
              className="w-full bg-[#ff6b35] text-white py-3 rounded-xl font-semibold hover:bg-orange-600 transition disabled:opacity-50"
            >
              {complaintBusy ? "Đang gửi..." : "Gửi khiếu nại"}
            </button>
          </div>
        </div>
      )}

      <ImageLightbox item={zoomItem} onClose={() => setZoomItem(null)} />
    </ConsumerShell>
  );
}
