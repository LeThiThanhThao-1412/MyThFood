"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { merchantApi, reviewApi, promotionApi } from "@mythfood/api-client";
import type { SelectedOptionGroup } from "@mythfood/api-client";
import {
  useAuthStore,
  useCartStore,
  useFavoritesStore,
  useFavoriteDishesStore,
} from "@mythfood/frontend-shared";
import MenuItemOptionDrawer from "@/components/MenuItemOptionDrawer";
import CartDrawer from "@/components/CartDrawer";
import { resolveConsumerId } from "@/lib/consumer";

// Key nội bộ cho tab "Tất cả" / "Flash Sale" — tránh trùng với tên danh mục thật.
const ALL_CATEGORY_KEY = "__all__";
const FLASH_SALE_CATEGORY_KEY = "__flash_sale__";
const CATEGORY_KEY_PREFIX = "cat:";

export default function RestaurantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { isAuthenticated, user, clearAuth } = useAuthStore();
  const { addItem, items } = useCartStore();
  const favorites = useFavoritesStore();
  const favDishes = useFavoriteDishesStore();
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [merchant, setMerchant] = useState<any>(null);
  const [menu, setMenu] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  // Mặc định "Tất cả" để khách thấy ngay toàn bộ danh mục + món.
  const [currentCategory, setCurrentCategory] =
    useState<string>(ALL_CATEGORY_KEY);
  const [categories, setCategories] = useState<any[]>([]);
  const [optionItem, setOptionItem] = useState<any>(null);
  const [reviews, setReviews] = useState<any[]>([]);
  const [avgRating, setAvgRating] = useState(0);
  const [promos, setPromos] = useState<any[]>([]);
  const [flashSales, setFlashSales] = useState<Map<string, any>>(new Map());
  const [cartOpen, setCartOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"menu" | "reviews">("menu");

  useEffect(() => {
    async function loadReviewsPromos() {
      try {
        const r: any = await reviewApi.getByMerchant(id);
        setReviews(Array.isArray(r?.data) ? r.data : []);
        setAvgRating(Number(r?.averageRating ?? 0));
      } catch {
        /* ignore */
      }
      try {
        const p: any = await promotionApi.getByMerchant(id);
        const list = Array.isArray(p?.data) ? p.data : [];
        setPromos(list.filter((x: any) => x.isActive));
      } catch {
        /* ignore */
      }
      try {
        const fs: any = await promotionApi.flashSale.listActive();
        const fsList = Array.isArray(fs?.data) ? fs.data : [];
        const map = new Map<string, any>();
        for (const s of fsList) {
          const items = Array.isArray(s.items)
            ? s.items
            : s.item
              ? [s.item]
              : [];
          for (const it of items) {
            if (it && it.menuItemId) {
              map.set(it.menuItemId, it);
            }
          }
        }
        setFlashSales(map);
      } catch {
        /* ignore */
      }
    }
    loadReviewsPromos();
  }, [id]);

  // Load the consumer's favourites so the ❤️ state is correct
  useEffect(() => {
    if (!isAuthenticated || !user) return;
    (async () => {
      const cid = await resolveConsumerId(user.id, user.fullName);
      if (cid) {
        await favorites.load(cid);
        await favDishes.load(cid);
      }
    })();
  }, [isAuthenticated, user, favorites.load, favDishes.load]);

  const isFav = favorites.isFavorite(id as string);

  async function handleToggleFavorite() {
    if (!isAuthenticated || !user) {
      router.push("/login");
      return;
    }
    setFavoriteBusy(true);
    try {
      const cid = await resolveConsumerId(user.id);
      if (!cid) return;
      await favorites.toggle(cid, id as string);
    } finally {
      setFavoriteBusy(false);
    }
  }

  async function handleToggleFavoriteDish(item: any) {
    if (!isAuthenticated || !user) {
      router.push("/login");
      return;
    }
    const cid = await resolveConsumerId(user.id, user.fullName);
    if (!cid) return;
    await favDishes.toggle(cid, item.id, {
      menuItemId: item.id,
      name: item.name,
      price: item.price,
      imageUrl: item.imageUrl ?? null,
      merchantId: id as string,
      merchantName: merchant?.name || "Nhà hàng",
    });
  }

  useEffect(() => {
    async function load() {
      try {
        const m = await merchantApi.getById(id);
        setMerchant(m);
        const menuData = await merchantApi.getMenu(id);
        const menuArr = Array.isArray(menuData) ? menuData : [];
        setMenu(menuArr);
        // Fetch danh mục (có thứ tự do nhà hàng cấu hình)
        const catData = await merchantApi.getMenuCategories(id);
        const catList = Array.isArray(catData) ? catData : [];
        setCategories(catList);
        // Mặc định chọn tab "Tất cả" — tab danh mục chỉ dùng để lọc.
        setCurrentCategory(ALL_CATEGORY_KEY);
      } catch {
        /* ignore */
      } finally {
        setLoading(false);
      }
    }
    if (id) load();
  }, [id]);

  // Can order only when merchant is manually open AND within operating hours
  const canOrder =
    !!merchant && merchant.isOpen !== false && merchant.isOpenNow !== false;

  const flashSaleFor = (menuItem: any) => flashSales.get(menuItem.id);

  const handleAddToCart = (menuItem: any) => {
    if (!isAuthenticated) {
      router.push("/login");
      return;
    }
    if (!canOrder) return;
    // Nếu món có tùy chọn → mở drawer trước khi thêm vào giỏ
    if (menuItem.optionGroups && menuItem.optionGroups.length > 0) {
      setOptionItem(menuItem);
      return;
    }
    const fs = flashSaleFor(menuItem);
    addItem({
      menuItem,
      quantity: 1,
      unitPrice: fs ? Number(fs.salePrice) : undefined,
      originalUnitPrice: fs ? Number(fs.originalPrice) : undefined,
      flashSaleLimitPerUser: fs ? Number(fs.limitPerUser) || 1 : undefined,
      merchantId: id,
      merchantName: merchant?.name || "",
    });
    flashAdded(menuItem.id);
  };

  const handleConfirmAdd = ({
    selectedGroups,
    quantity,
    note,
  }: {
    selectedGroups: SelectedOptionGroup[];
    quantity: number;
    note: string;
  }) => {
    if (!optionItem) return;
    const fs = flashSaleFor(optionItem);
    const base = fs ? Number(fs.salePrice) : optionItem.price || 0;
    const optionDelta = (selectedGroups || [])
      .flatMap((g) => g.options || [])
      .reduce(
        (sum, o) => sum + (Number(o.priceDelta) || 0) * (o.quantity ?? 1),
        0,
      );
    addItem({
      menuItem: optionItem,
      quantity,
      selectedGroups,
      unitPrice: base + optionDelta,
      originalUnitPrice: fs
        ? Number(fs.originalPrice) + optionDelta
        : undefined,
      flashSaleLimitPerUser: fs ? Number(fs.limitPerUser) || 1 : undefined,
      specialInstructions: note || undefined,
      merchantId: id,
      merchantName: merchant?.name || "",
    });
    setOptionItem(null);
    flashAdded(optionItem.id);
  };

  const flashAdded = (menuItemId: string) => {
    setAddedIds((prev) => new Set(prev).add(menuItemId));
    setTimeout(() => {
      setAddedIds((prev) => {
        const next = new Set(prev);
        next.delete(menuItemId);
        return next;
      });
    }, 1500);
  };

  const cartCount = items.reduce((s, i) => s + i.quantity, 0);

  // Group menu by category (theo thứ tự danh mục nhà hàng cấu hình)
  const groupedMenu: Record<string, any[]> = {};
  const categoryOrder: string[] = [];
  const seen = new Set<string>();
  for (const c of categories) {
    const name = c.name;
    if (menu.some((i) => (i.category || "Khác") === name)) {
      categoryOrder.push(name);
      seen.add(name);
    }
  }
  menu.forEach((item) => {
    const cat = item.category || "Khác";
    if (!groupedMenu[cat]) groupedMenu[cat] = [];
    groupedMenu[cat].push(item);
    if (!seen.has(cat)) {
      seen.add(cat);
      categoryOrder.push(cat);
    }
  });

  // Món đang flash sale trong thực đơn của nhà hàng này.
  const flashSaleItems = menu.filter((item) => flashSales.has(item.id));

  // Tab danh mục: Flash Sale (nếu có) → Tất cả → từng danh mục.
  const categoryTabs: {
    key: string;
    label: string;
    count: number;
    isFlashSale?: boolean;
  }[] = [
    ...(flashSaleItems.length > 0
      ? [
          {
            key: FLASH_SALE_CATEGORY_KEY,
            label: "🔥 Flash Sale",
            count: flashSaleItems.length,
            isFlashSale: true,
          },
        ]
      : []),
    {
      key: ALL_CATEGORY_KEY,
      label: "Tất cả",
      count: menu.length,
    },
    ...categoryOrder.map((cat) => ({
      key: `${CATEGORY_KEY_PREFIX}${cat}`,
      label: cat,
      count: groupedMenu[cat]?.length ?? 0,
    })),
  ];

  // Tab đang chọn có thể không còn tồn tại (menu/danh mục đổi) → quay về "Tất cả".
  const activeCategoryKey = categoryTabs.some((t) => t.key === currentCategory)
    ? currentCategory
    : ALL_CATEGORY_KEY;

  // "Tất cả" hiển thị toàn bộ danh mục + món; các tab khác chỉ để lọc.
  // Flash Sale nằm trong "Tất cả" và luôn được ưu tiên hiển thị đầu tiên.
  const visibleSections =
    activeCategoryKey === FLASH_SALE_CATEGORY_KEY
      ? [
          {
            key: FLASH_SALE_CATEGORY_KEY,
            title: "Flash Sale",
            items: flashSaleItems,
            isFlashSale: true,
          },
        ]
      : activeCategoryKey === ALL_CATEGORY_KEY
        ? [
            ...(flashSaleItems.length > 0
              ? [
                  {
                    key: FLASH_SALE_CATEGORY_KEY,
                    title: "Flash Sale",
                    items: flashSaleItems,
                    isFlashSale: true,
                  },
                ]
              : []),
            ...categoryOrder.map((cat) => ({
              key: `${CATEGORY_KEY_PREFIX}${cat}`,
              title: cat,
              items: groupedMenu[cat] || [],
              isFlashSale: false,
            })),
          ]
        : (() => {
            const cat = activeCategoryKey.slice(CATEGORY_KEY_PREFIX.length);
            return [
              {
                key: activeCategoryKey,
                title: cat,
                items: groupedMenu[cat] || [],
                isFlashSale: false,
              },
            ];
          })();

  if (loading) {
    return (
      <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#f0f2f5]">
        <header className="w-full bg-white shadow-sm sticky top-0 z-50">
          <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 h-16 flex items-center">
            <div className="h-5 bg-gray-200 rounded w-48 animate-pulse" />
          </div>
        </header>
        <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 py-4 sm:py-6">
          <div className="bg-white rounded-2xl shadow-sm p-6 mb-6 animate-pulse">
            <div className="h-7 bg-gray-200 rounded w-1/3 mb-3" />
            <div className="h-4 bg-gray-200 rounded w-1/2 mb-2" />
            <div className="h-4 bg-gray-200 rounded w-3/4" />
          </div>
          <div className="space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="bg-white rounded-2xl shadow-sm p-5 animate-pulse"
              >
                <div className="h-4 bg-gray-200 rounded w-2/3 mb-2" />
                <div className="h-3 bg-gray-200 rounded w-1/3" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Not found
  if (!merchant) {
    return (
      <div className="min-h-screen bg-[#f0f2f5] flex items-center justify-center">
        <div className="text-center bg-white rounded-2xl shadow-sm p-10">
          <p className="text-5xl mb-4">🔍</p>
          <p className="text-gray-500 text-lg font-medium">
            Không tìm thấy nhà hàng
          </p>
          <Link
            href="/restaurants"
            className="mt-4 inline-block bg-[#ff6b35] text-white px-6 py-2.5 rounded-full font-semibold text-sm hover:bg-orange-600 transition"
          >
            ← Quay lại danh sách
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#f0f2f5] flex flex-col">
      {/* ===== TOP NAVBAR ===== */}
      <header className="w-full bg-white shadow-sm sticky top-0 z-50">
        <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-6">
          <div className="flex items-center justify-between h-16 gap-2 sm:gap-4">
            {/* Left: Back + Restaurant name */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <Link
                href="/restaurants"
                className="text-gray-400 hover:text-[#ff6b35] text-lg transition shrink-0"
              >
                ←
              </Link>
              <h1 className="text-lg font-bold text-[#1a1a2e] truncate">
                {merchant.name}
              </h1>
            </div>

            {/* Right */}
            <div className="flex items-center gap-2 sm:gap-4">
              {isAuthenticated ? (
                <>
                  <button
                    onClick={() => setCartOpen(true)}
                    className="relative text-xl hover:scale-110 transition-transform"
                  >
                    🛒
                    {cartCount > 0 && (
                      <span className="absolute -top-1.5 -right-2 bg-[#ff6b35] text-white text-[10px] font-bold w-[18px] h-[18px] rounded-full flex items-center justify-center">
                        {cartCount}
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 bg-[#ff6b35] rounded-full flex items-center justify-center text-white font-bold text-sm">
                      {user?.fullName?.charAt(0)?.toUpperCase() || "?"}
                    </div>
                    <button
                      onClick={() => {
                        clearAuth();
                        router.push("/");
                      }}
                      className="hidden sm:block text-xs text-gray-400 hover:text-red-500 transition"
                    >
                      Đăng xuất
                    </button>
                  </div>
                </>
              ) : (
                <Link
                  href="/login"
                  className="bg-[#ff6b35] text-white px-5 py-2.5 rounded-full text-sm font-semibold hover:bg-orange-600 transition shadow-md"
                >
                  Đăng nhập
                </Link>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ===== MAIN ===== */}
      {/* w-full: tránh flex item (cột flex-col) bị tính bề rộng theo fit-content
          của dải tab danh mục thực đơn / giá tiền (whitespace-nowrap). */}
      <main className="w-full min-w-0 max-w-[1920px] mx-auto px-3 sm:px-6 py-4 sm:py-6">
        {/* Restaurant Info Card */}
        <div
          className={`rounded-2xl p-4 sm:p-8 text-white shadow-lg mb-6 relative overflow-hidden ${merchant.coverImageUrl ? "" : "bg-gradient-to-br from-[#f093fb] to-[#f5576c]"}`}
          style={
            merchant.coverImageUrl
              ? {
                  backgroundImage: `linear-gradient(rgba(0,0,0,0.35), rgba(0,0,0,0.5)), url(${merchant.coverImageUrl})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }
              : undefined
          }
        >
          {/* Decorative circles */}
          <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/2" />
          <div className="absolute bottom-0 left-0 w-24 h-24 bg-white/10 rounded-full translate-y-1/2 -translate-x-1/2" />

          <div className="relative z-10 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
            <div>
              <div className="flex items-start gap-3">
                <h2 className="text-2xl sm:text-3xl font-extrabold mb-2">
                  {merchant.name}
                </h2>
                <button
                  type="button"
                  onClick={handleToggleFavorite}
                  disabled={favoriteBusy}
                  aria-label={isFav ? "Bỏ yêu thích" : "Yêu thích"}
                  title={isFav ? "Bỏ yêu thích" : "Yêu thích nhà hàng"}
                  className={`text-2xl transition-transform hover:scale-125 disabled:opacity-50 ${
                    isFav ? "" : "grayscale opacity-70"
                  }`}
                >
                  {isFav ? "❤️" : "🤍"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm text-white/80">
                <span className="bg-white/20 px-2.5 py-0.5 rounded-full font-semibold">
                  ⭐ {Number(merchant.rating || 0).toFixed(1)}
                </span>
                <span>📍 {merchant.address}</span>
              </div>
              {merchant.phone && (
                <p className="text-sm text-white/60 mt-1">
                  📞 {merchant.phone}
                </p>
              )}
              {merchant.description && (
                <p className="text-sm text-white/70 mt-3 max-w-lg line-clamp-2">
                  {merchant.description}
                </p>
              )}
            </div>
            {merchant.logoUrl ? (
              <img
                src={merchant.logoUrl}
                alt={merchant.name}
                className="w-20 h-20 rounded-full object-cover border-2 border-white/40 shrink-0"
              />
            ) : (
              <div className="text-5xl sm:text-6xl">🍽️</div>
            )}
          </div>
        </div>

        {/* Closed banner */}
        {merchant.isOpen === false && (
          <div className="bg-red-50 border border-red-200 text-red-600 rounded-2xl p-4 mb-6 flex items-center gap-3">
            <span className="text-2xl">🔴</span>
            <div>
              <p className="font-semibold">Nhà hàng đang tạm đóng cửa</p>
              <p className="text-sm">
                Hiện tại không thể đặt món. Vui lòng quay lại sau.
              </p>
            </div>
          </div>
        )}

        {/* Out-of-hours banner */}
        {merchant.isOpen !== false && merchant.isOpenNow === false && (
          <div className="bg-amber-50 border border-amber-200 text-amber-700 rounded-2xl p-4 mb-6 flex items-center gap-3">
            <span className="text-2xl">🌙</span>
            <div>
              <p className="font-semibold">Nhà hàng đang ngoài giờ hoạt động</p>
              <p className="text-sm">
                Hiện tại không thể đặt món. Vui lòng quay lại trong giờ hoạt
                động.
              </p>
            </div>
          </div>
        )}

        {/* Tabs: Thực đơn / Đánh giá */}
        <div className="flex gap-2 mb-6 bg-white rounded-2xl p-1.5 shadow-sm border border-gray-100">
          <button
            type="button"
            onClick={() => setActiveTab("menu")}
            className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition ${
              activeTab === "menu"
                ? "bg-[#ff6b35] text-white shadow-md"
                : "text-gray-500 hover:bg-gray-50"
            }`}
          >
            📋 Thực đơn
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("reviews")}
            className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition ${
              activeTab === "reviews"
                ? "bg-[#ff6b35] text-white shadow-md"
                : "text-gray-500 hover:bg-gray-50"
            }`}
          >
            ⭐ Đánh giá ({reviews.length})
          </button>
        </div>

        {/* Menu section */}
        {activeTab === "menu" && (
          <>
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-extrabold text-[#1a1a2e]">
                  📋 Thực đơn{" "}
                  <span className="text-gray-400 text-sm font-normal">
                    ({menu.length} món)
                  </span>
                </h2>
              </div>

              {/* Category tabs: Flash Sale (nếu có) → Tất cả → từng danh mục */}
              {menu.length > 0 && (
                <div className="flex gap-2 mb-5 overflow-x-auto touch-pan-x overscroll-x-contain hide-scrollbar pb-1">
                  {categoryTabs.map((tab) => {
                    const active = activeCategoryKey === tab.key;
                    return (
                      <button
                        key={tab.key}
                        onClick={() => setCurrentCategory(tab.key)}
                        className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all shrink-0 ${
                          active
                            ? tab.isFlashSale
                              ? "bg-gradient-to-r from-[#ff6b35] to-[#ffa62b] text-white shadow-md shadow-orange-200"
                              : "bg-[#ff6b35] text-white shadow-md shadow-orange-200"
                            : tab.isFlashSale
                              ? "bg-orange-50 text-[#ff6b35] border border-orange-200 hover:border-orange-400"
                              : "bg-white text-gray-600 border border-gray-100 hover:border-orange-200"
                        }`}
                      >
                        {tab.label}
                        <span
                          className={`ml-1.5 text-[11px] ${
                            active
                              ? "text-white/80"
                              : tab.isFlashSale
                                ? "text-[#ff6b35]/70"
                                : "text-gray-400"
                          }`}
                        >
                          ({tab.count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {menu.length === 0 ? (
                <div className="bg-white rounded-2xl shadow-sm p-12 text-center">
                  <p className="text-4xl mb-3">📋</p>
                  <p className="text-gray-400 font-medium">
                    Nhà hàng chưa có thực đơn
                  </p>
                </div>
              ) : (
                <div className="space-y-8">
                  {visibleSections.map((section) => {
                    if (section.items.length === 0) return null;
                    return (
                      <div
                        key={section.key}
                        className={
                          section.isFlashSale
                            ? "relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#ff6b35] via-[#ff7d3c] to-[#ffa62b] p-4 sm:p-5 shadow-lg shadow-orange-200/70 ring-1 ring-orange-300/60"
                            : ""
                        }
                      >
                        {section.isFlashSale && (
                          <>
                            <div className="pointer-events-none absolute -top-12 -right-10 h-36 w-36 rounded-full bg-white/15" />
                            <div className="pointer-events-none absolute -bottom-14 -left-10 h-32 w-32 rounded-full bg-white/10" />
                          </>
                        )}
                        <h3
                          className={`relative text-base font-bold mb-3 flex items-center gap-2 ${
                            section.isFlashSale
                              ? "text-white"
                              : "text-[#ff6b35]"
                          }`}
                        >
                          <span>{section.isFlashSale ? "🔥" : "🍽️"}</span>
                          {section.title}
                          <span
                            className={`text-xs font-normal ${
                              section.isFlashSale
                                ? "text-white/80"
                                : "text-gray-400"
                            }`}
                          >
                            ({section.items.length})
                          </span>
                          {section.isFlashSale && (
                            <span className="ml-auto text-[10px] font-bold bg-white/25 text-white px-2.5 py-1 rounded-full whitespace-nowrap">
                              Ưu đãi có hạn
                            </span>
                          )}
                        </h3>
                        <div className="relative space-y-3">
                          {section.items.map((item: any) => {
                            const isAdded = addedIds.has(item.id);
                            const fsItem = flashSales.get(item.id);
                            return (
                              <div
                                key={item.id}
                                className="bg-white rounded-2xl shadow-sm p-3 sm:p-5 hover:shadow-md transition-all"
                              >
                                {/* Bố cục 2 cột [ảnh] | [thông tin + giá + nút] để
                                    tên món không bị bóp còn 1 ký tự trên mobile. */}
                                <div className="flex items-start gap-3">
                                  {item.imageUrl ? (
                                    <img
                                      src={item.imageUrl}
                                      alt={item.name}
                                      className="w-20 h-20 shrink-0 rounded-xl object-cover bg-gray-100"
                                    />
                                  ) : (
                                    <div className="w-20 h-20 shrink-0 rounded-xl bg-gradient-to-br from-[#f093fb] to-[#f5576c] flex items-center justify-center text-2xl">
                                      🍽️
                                    </div>
                                  )}
                                  <div className="flex-1 min-w-0 flex flex-col justify-between self-stretch">
                                    <div className="flex items-start justify-between gap-2">
                                      <h4 className="font-semibold text-gray-800 text-sm sm:text-base line-clamp-2 leading-snug">
                                        {item.name}
                                      </h4>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleToggleFavoriteDish(item)
                                        }
                                        aria-label={
                                          favDishes.isFavorite(item.id)
                                            ? "Bỏ yêu thích món"
                                            : "Yêu thích món"
                                        }
                                        title={
                                          favDishes.isFavorite(item.id)
                                            ? "Bỏ yêu thích món"
                                            : "Yêu thích món ăn"
                                        }
                                        className={`shrink-0 text-lg leading-none transition-transform hover:scale-125 ${
                                          favDishes.isFavorite(item.id)
                                            ? ""
                                            : "grayscale opacity-60"
                                        }`}
                                      >
                                        {favDishes.isFavorite(item.id)
                                          ? "❤️"
                                          : "🤍"}
                                      </button>
                                    </div>
                                    {item.description && (
                                      <p className="text-xs text-gray-500 line-clamp-1 mt-0.5">
                                        {item.description}
                                      </p>
                                    )}
                                    <div className="flex items-center justify-between gap-2 mt-2">
                                      <div className="flex flex-col items-start min-w-0">
                                        {fsItem && (
                                          <span className="text-[10px] font-bold bg-red-500 text-white px-1.5 py-0.5 rounded-full whitespace-nowrap">
                                            🔥 FLASH SALE
                                          </span>
                                        )}
                                        <span className="flex items-baseline gap-1.5 whitespace-nowrap">
                                          {fsItem && (
                                            <span className="text-xs text-gray-400 line-through">
                                              {item.price?.toLocaleString(
                                                "vi-VN",
                                              )}
                                              ₫
                                            </span>
                                          )}
                                          <span
                                            className={`font-bold text-base ${fsItem ? "text-red-500" : "text-[#ff6b35]"}`}
                                          >
                                            {(fsItem
                                              ? Number(fsItem.salePrice)
                                              : item.price
                                            )?.toLocaleString("vi-VN")}
                                            ₫
                                          </span>
                                        </span>
                                        {fsItem && (
                                          <span className="text-[10px] text-gray-400 whitespace-nowrap">
                                            Tối đa{" "}
                                            {Number(fsItem.limitPerUser) || 1}{" "}
                                            suất/khách
                                          </span>
                                        )}
                                      </div>
                                      <button
                                        onClick={() => handleAddToCart(item)}
                                        disabled={!canOrder}
                                        className={`shrink-0 px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
                                          !canOrder
                                            ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                                            : isAdded
                                              ? "bg-green-500 text-white scale-105"
                                              : "bg-[#ff6b35] text-white hover:bg-orange-600 shadow-md shadow-orange-200"
                                        }`}
                                      >
                                        {merchant?.isOpen === false
                                          ? "Đóng cửa"
                                          : merchant?.isOpenNow === false
                                            ? "Ngoài giờ"
                                            : isAdded
                                              ? "✅ Đã thêm"
                                              : "+ Thêm"}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Promotions */}
            {promos.length > 0 && (
              <div className="mb-6">
                <h3 className="text-lg font-extrabold text-[#1a1a2e] mb-3">
                  🏷️ Ưu đãi
                </h3>
                <div className="flex flex-wrap gap-2">
                  {promos.map((p: any) => (
                    <span
                      key={p.id}
                      className="bg-[#fff7ed] text-[#ff6b35] border border-orange-200 rounded-xl px-3 py-2 text-sm font-semibold"
                    >
                      {p.code} ·{" "}
                      {p.type === "PERCENT" ? `${p.value}%` : `${p.value}đ`}{" "}
                      {p.target === "SHIPPING" ? "phí ship" : "món ăn"}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* Reviews */}
        {activeTab === "reviews" && (
          <div className="mb-6">
            <h3 className="text-lg font-extrabold text-[#1a1a2e] mb-3">
              ⭐ Đánh giá ({reviews.length})
            </h3>
            {avgRating > 0 && (
              <p className="text-sm text-gray-500 mb-3">
                Trung bình:{" "}
                <span className="font-bold text-[#ff6b35]">
                  {avgRating.toFixed(1)}
                </span>{" "}
                ⭐
              </p>
            )}
            {reviews.length === 0 ? (
              <p className="text-sm text-gray-400 bg-white rounded-2xl shadow-sm p-4">
                Chưa có đánh giá nào
              </p>
            ) : (
              <div className="space-y-3">
                {reviews.slice(0, 10).map((r: any) => (
                  <div
                    key={r.id}
                    className="bg-white rounded-2xl shadow-sm p-4"
                  >
                    <span className="text-yellow-500 text-sm">
                      {"⭐".repeat(Math.max(0, Math.min(5, r.rating)))}
                    </span>
                    {r.comment && (
                      <p className="text-sm text-gray-700 mt-1">{r.comment}</p>
                    )}
                    {r.images && r.images.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-3">
                        {r.images.map((img: string, idx: number) => (
                          <img
                            key={idx}
                            src={img}
                            alt={`Ảnh đánh giá ${idx + 1}`}
                            className="w-20 h-20 rounded-xl object-cover border border-gray-100"
                          />
                        ))}
                      </div>
                    )}
                    {r.merchantReply && (
                      <div className="mt-2 bg-[#fff7ed] rounded-xl p-3 text-sm">
                        <p className="font-semibold text-[#ff6b35] text-xs mb-1">
                          🏪 Nhà hàng phản hồi:
                        </p>
                        <p className="text-gray-700">{r.merchantReply}</p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Spacer */}
        <div className="h-6" />
      </main>

      {/* Cart drawer */}
      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />

      <footer className="bg-[#1a1a2e] text-white/60 py-6 mt-auto hidden lg:block">
        <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 text-center text-xs">
          © {new Date().getFullYear()} MyThFood · Nền tảng giao đồ ăn hàng đầu
          Việt Nam
        </div>
      </footer>

      {/* ===== MOBILE BOTTOM NAV ===== */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-white flex justify-around py-2 pb-3 border-t border-gray-100 shadow-[0_-2px_10px_rgba(0,0,0,0.05)] z-[100]">
        <Link
          href="/dashboard"
          className="flex flex-col items-center text-[10px] text-gray-400 no-underline"
        >
          <span className="text-[22px]">🏠</span>
          <span>Trang chủ</span>
        </Link>
        <Link
          href="/restaurants"
          className="flex flex-col items-center text-[10px] text-[#ff6b35] no-underline"
        >
          <span className="text-[22px]">🔍</span>
          <span>Tìm kiếm</span>
        </Link>
        <Link
          href="/cart"
          className="flex flex-col items-center text-[10px] text-gray-400 no-underline relative"
        >
          <span className="text-[22px]">🛒</span>
          <span>Giỏ hàng</span>
          {cartCount > 0 && (
            <span className="absolute -top-1 -right-2 bg-[#ff6b35] text-white text-[10px] font-bold w-[18px] h-[18px] rounded-full flex items-center justify-center">
              {cartCount}
            </span>
          )}
        </Link>
        <Link
          href="/orders"
          className="flex flex-col items-center text-[10px] text-gray-400 no-underline"
        >
          <span className="text-[22px]">📦</span>
          <span>Đơn hàng</span>
        </Link>
        <button
          onClick={() => {
            if (isAuthenticated) {
              clearAuth();
              router.push("/");
            } else router.push("/login");
          }}
          className="flex flex-col items-center text-[10px] text-gray-400 bg-transparent border-none font-sans cursor-pointer"
        >
          <span className="text-[22px]">👤</span>
          <span>Tài khoản</span>
        </button>
      </nav>

      <div className="lg:hidden h-20" />

      {/* ===== OPTION DRAWER ===== */}
      <MenuItemOptionDrawer
        menuItem={optionItem}
        onClose={() => setOptionItem(null)}
        onAdd={handleConfirmAdd}
        flashSalePrice={
          optionItem && flashSaleFor(optionItem)
            ? Number(flashSaleFor(optionItem).salePrice)
            : null
        }
        flashSaleOriginalPrice={
          optionItem && flashSaleFor(optionItem)
            ? Number(flashSaleFor(optionItem).originalPrice)
            : null
        }
        flashSaleLimitPerUser={
          optionItem && flashSaleFor(optionItem)
            ? Number(flashSaleFor(optionItem).limitPerUser) || 1
            : null
        }
      />
    </div>
  );
}
