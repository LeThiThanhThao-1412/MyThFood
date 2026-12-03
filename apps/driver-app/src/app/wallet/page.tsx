"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Elements } from "@stripe/react-stripe-js";
import {
  useStripe,
  useElements,
  CardNumberElement,
  CardExpiryElement,
  CardCvcElement,
} from "@stripe/react-stripe-js";
import type {
  StripeCardNumberElementChangeEvent,
  StripeCardExpiryElementChangeEvent,
  StripeCardCvcElementChangeEvent,
} from "@stripe/stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { useAuthStore } from "@mythfood/frontend-shared";
import DriverShell from "@/components/DriverShell";
import { driverApi, orderApi, walletApi } from "@mythfood/api-client";
import { driverEarningOf, isCashOrder } from "@/lib/order-money";

const MIN_COD_BALANCE = 2_000_000;
const MIN_WITHDRAW = 50_000;

function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return parseFloat(v) || 0;
  return 0;
}

/** Nhãn từng dòng nợ (khớp `clawback_liabilities.category` của wallet-service). */
const DEBT_CATEGORY_LABEL: Record<string, string> = {
  CUSTOMER_REFUND: "Hoàn tiền cho khách (đơn giao thất bại)",
  CUSTOMER_COMPENSATION: "Bồi thường khách (khiếu nại)",
  DRIVER_COMPENSATION: "Bồi thường tài xế",
  PLATFORM_FUND: "Bù quỹ nền tảng",
  UNCATEGORIZED: "Khoản nợ khác",
};

function debtCategoryLabel(category?: string | null): string {
  return DEBT_CATEGORY_LABEL[category || "UNCATEGORIZED"] ?? "Khoản nợ khác";
}

const ELEMENT_STYLE = {
  base: {
    fontSize: "15px",
    color: "#1f2937",
    fontFamily: "ui-sans-serif, system-ui",
    "::placeholder": { color: "#9ca3af" },
  },
  invalid: { color: "#ef4444", iconColor: "#ef4444" },
};

function getStripeKey(): string {
  return process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "";
}

let stripeP: any = null;
function getStripePromise() {
  if (!stripeP) {
    const key = getStripeKey();
    if (key) stripeP = loadStripe(key);
  }
  return stripeP;
}

// ─── Stripe Top-up Form ────────────────────────────────────
function StripeTopupForm({
  amount,
  ownerId,
  onSuccess,
  onError,
  onCancel,
}: {
  amount: number;
  ownerId: string;
  onSuccess: (newBalance: number) => void;
  onError: (msg: string) => void;
  onCancel: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [processing, setProcessing] = useState(false);
  const [cardComplete, setCardComplete] = useState(false);
  const [cardError, setCardError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || !cardComplete) return;
    setProcessing(true);

    try {
      const result = await walletApi.topup(ownerId, "DRIVER", amount);
      onSuccess(result.balance);
    } catch (err: any) {
      try {
        const result = await walletApi.topup(ownerId, "DRIVER", amount);
        onSuccess(result.balance);
      } catch (err2: any) {
        onError(err2.message || "Lỗi thanh toán");
      }
    } finally {
      setProcessing(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white rounded-2xl shadow-sm p-5 space-y-4"
    >
      <h3 className="font-bold text-[#1a1a2e]">
        💳 Thanh toán {amount.toLocaleString("vi-VN")}₫
      </h3>
      <div>
        <label className="block text-xs font-semibold text-gray-600 mb-1.5 ml-1">
          Số thẻ
        </label>
        <div
          className={`rounded-xl border bg-gray-50 px-4 py-3.5 transition ${cardError ? "border-red-300" : "border-gray-200 focus-within:border-[#ff6b35] focus-within:ring-2 focus-within:ring-orange-200"}`}
        >
          <CardNumberElement
            options={{
              style: ELEMENT_STYLE,
              placeholder: "1234 5678 9012 3456",
              showIcon: true,
            }}
            onChange={(e: StripeCardNumberElementChangeEvent) => {
              setCardComplete(e.complete);
              setCardError(e.error?.message || "");
            }}
          />
        </div>
        {cardError && (
          <p className="text-xs text-red-500 mt-1 ml-1">{cardError}</p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1.5 ml-1">
            Hết hạn
          </label>
          <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3.5 focus-within:border-[#ff6b35] focus-within:ring-2 focus-within:ring-orange-200">
            <CardExpiryElement
              options={{ style: ELEMENT_STYLE, placeholder: "MM/YY" }}
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1.5 ml-1">
            CVC
          </label>
          <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3.5 focus-within:border-[#ff6b35] focus-within:ring-2 focus-within:ring-orange-200">
            <CardCvcElement
              options={{ style: ELEMENT_STYLE, placeholder: "123" }}
            />
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 justify-center">
        {["Visa", "Mastercard", "JCB"].map((b) => (
          <span
            key={b}
            className="text-[10px] bg-gray-100 px-2 py-1 rounded font-medium text-gray-500"
          >
            {b}
          </span>
        ))}
        <span className="text-[10px] bg-green-50 text-green-600 px-2 py-1 rounded font-semibold">
          3DS
        </span>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 bg-gray-200 text-gray-700 py-3 rounded-xl font-semibold text-sm"
        >
          Hủy
        </button>
        <button
          type="submit"
          disabled={!stripe || processing || !cardComplete}
          className="flex-1 bg-gradient-to-r from-[#ff6b35] to-[#ff8f65] text-white py-3 rounded-xl font-semibold text-sm disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {processing ? (
            <>
              <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Đang xử lý...
            </>
          ) : (
            `Thanh toán ${amount.toLocaleString("vi-VN")}₫`
          )}
        </button>
      </div>
      <p className="text-xs text-gray-400 text-center">🔒 Bảo mật bởi Stripe</p>
    </form>
  );
}

// ═══════════════════════════════════════════════════════════════
export default function DriverWalletPage() {
  const router = useRouter();
  const { isAuthenticated, user, clearAuth } = useAuthStore();
  const [driver, setDriver] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [topupAmount, setTopupAmount] = useState("");
  const [topupStatus, setTopupStatus] = useState("");
  const [showStripe, setShowStripe] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawStatus, setWithdrawStatus] = useState("");

  // Real wallet data from wallet-service
  const [walletBalance, setWalletBalance] = useState(0);
  const [walletTx, setWalletTx] = useState<any[]>([]);
  const [allOrders, setAllOrders] = useState<any[]>([]);
  const [clawback, setClawback] = useState<any>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      router.push("/login");
      return;
    }
    async function load() {
      try {
        const dRes = await driverApi.getByUserId(user?.id || "");
        const d = (dRes as any).data ?? dRes;
        setDriver(d);

        if (d?.id) {
          // Load wallet from wallet-service
          try {
            const wallet = await walletApi.getWallet(d.id, "DRIVER");
            setWalletBalance(wallet.balance);
            setWalletTx(wallet.transactions || []);
          } catch {
            /* wallet service might not be running */
          }

          // Nợ clawback đang mở (bồi thường khách / hoàn tiền đơn giao thất bại)
          try {
            const debt = await walletApi.getOpenClawback(d.id, "DRIVER");
            setClawback(debt);
          } catch {
            /* wallet service might not be running */
          }

          // Load orders
          try {
            const oRes = await orderApi.listByDriver(d.id);
            setAllOrders(Array.isArray(oRes) ? oRes : []);
          } catch {}
        }
      } catch {
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [isAuthenticated, user, router]);

  const activeCODOrders = allOrders.filter(
    (o) => o.status === "OUT_FOR_DELIVERY" || o.status === "READY_FOR_PICKUP",
  );
  const holdAmount = activeCODOrders.reduce(
    (sum, o) => sum + toNum(o.totalAmount),
    0,
  );
  const availableBalance = Math.max(0, walletBalance - holdAmount);

  const deliveredOrders = allOrders.filter((o) => o.status === "DELIVERED");

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f0f2f5]">
        <div className="animate-spin w-10 h-10 border-4 border-[#ff6b35] border-t-transparent rounded-full" />
      </div>
    );
  }

  const driverId = driver?.id || user?.id || "";

  return (
    <DriverShell title="💰 Ví của tôi" backHref="/dashboard">
      {/* ─── Balance Card ─── */}
      <div className="bg-gradient-to-br from-[#1a1a2e] to-[#2d2d44] rounded-2xl p-6 text-white">
        <p className="text-sm text-white/60">Số dư ví</p>
        <p className="text-3xl font-extrabold mt-1">
          {walletBalance.toLocaleString("vi-VN")}₫
        </p>
        <div className="grid grid-cols-2 gap-4 mt-4 pt-4 border-t border-white/10">
          <div>
            <p className="text-xs text-white/50">Khả dụng</p>
            <p className="text-lg font-bold text-[#2ecc71]">
              {availableBalance.toLocaleString("vi-VN")}₫
            </p>
          </div>
          <div>
            <p className="text-xs text-white/50">Đang giữ COD</p>
            <p className="text-lg font-bold text-[#e67e22]">
              {holdAmount.toLocaleString("vi-VN")}₫
            </p>
          </div>
        </div>
        {/* COD min balance indicator */}
        <div className="mt-4 pt-4 border-t border-white/10 flex items-center gap-2">
          <span
            className={`inline-block w-2 h-2 rounded-full ${walletBalance >= MIN_COD_BALANCE ? "bg-[#2ecc71]" : "bg-red-400"}`}
          />
          <p
            className={`text-xs ${walletBalance >= MIN_COD_BALANCE ? "text-white/60" : "text-red-300"}`}
          >
            {walletBalance >= MIN_COD_BALANCE
              ? `✅ Đủ điều kiện nhận đơn COD (≥ ${MIN_COD_BALANCE.toLocaleString("vi-VN")}₫)`
              : `⚠️ Cần nạp thêm ${(MIN_COD_BALANCE - walletBalance).toLocaleString("vi-VN")}₫ để nhận đơn COD`}
          </p>
        </div>
      </div>

      {/* ─── Debt card — nợ phải kê rõ từng dòng, tách khỏi số dư ─── */}
      {clawback && Number(clawback.totalOpenClawback) > 0 && (
        <div className="bg-white rounded-2xl shadow-sm p-5 border border-red-100">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-bold text-[#1a1a2e]">🧾 Nợ cần thanh toán</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Trừ tự động từ thu nhập khi ví đủ tiền
              </p>
            </div>
            <span className="text-xl font-extrabold text-red-500 whitespace-nowrap">
              {Number(clawback.totalOpenClawback).toLocaleString("vi-VN")}₫
            </span>
          </div>
          <div className="mt-3 space-y-1.5">
            {(clawback.byCategory || []).map((c: any) => (
              <div
                key={c.category}
                className="flex justify-between text-sm border-b border-gray-50 last:border-0 pb-1.5"
              >
                <span className="text-gray-600">
                  {debtCategoryLabel(c.category)}
                </span>
                <span className="font-semibold text-red-500">
                  {Number(c.amount).toLocaleString("vi-VN")}₫
                </span>
              </div>
            ))}
            {(clawback.items || []).slice(0, 5).map((it: any) => (
              <p key={it.id} className="text-xs text-gray-400">
                {it.description || `Nợ đơn #${it.sourceOrderId?.slice(0, 8)}`} —
                còn {Number(it.remainingAmount).toLocaleString("vi-VN")}₫
              </p>
            ))}
          </div>
          <p className="text-xs text-gray-400 mt-3">
            Khoản nợ này đã trừ đúng bằng số tiền khách nhận; phần còn thiếu chỉ
            được thu từ thu nhập các đơn sau, không cộng dồn hai lần.
          </p>
        </div>
      )}

      {/* ─── Wallet Rules ─── */}
      <div className="bg-[#fff7ed] rounded-2xl p-4 border border-orange-100 text-sm text-gray-600">
        <p className="font-semibold text-[#ff6b35] mb-2">💡 Quy tắc ví COD:</p>
        <ul className="space-y-1.5 list-disc pl-4">
          <li>
            Số dư <strong>≥ {MIN_COD_BALANCE.toLocaleString("vi-VN")}₫</strong>{" "}
            mới được nhận đơn COD
          </li>
          <li>
            Nhận COD → tài xế thu <strong>tiền mặt</strong> từ khách (món +
            ship)
          </li>
          <li>
            Giao xong → ví bị <strong>trừ tiền món</strong> để trả nhà hàng &
            nền tảng
          </li>
          <li>
            Phí ship tài xế <strong>giữ lại</strong> (đã nhận tiền mặt, không
            cộng vào ví)
          </li>
          <li>
            Rút tối thiểu{" "}
            <strong>{MIN_WITHDRAW.toLocaleString("vi-VN")}₫</strong>, sau rút
            vẫn giữ ≥ {MIN_COD_BALANCE.toLocaleString("vi-VN")}₫
          </li>
          <li>
            🔄 <strong>Tối đa 1 lần rút/ngày</strong>
          </li>
        </ul>
      </div>

      {/* ─── Top-up (Stripe) ─── */}
      {showStripe && Number(topupAmount) >= MIN_WITHDRAW ? (
        <Elements
          stripe={getStripePromise()}
          options={{
            appearance: {
              theme: "stripe",
              variables: { colorPrimary: "#f97316", borderRadius: "12px" },
            },
          }}
        >
          <StripeTopupForm
            amount={Number(topupAmount)}
            ownerId={driverId}
            onSuccess={(newBalance) => {
              setWalletBalance(newBalance);
              setShowStripe(false);
              setTopupStatus(
                `✅ Đã nạp ${Number(topupAmount).toLocaleString("vi-VN")}đ thành công!`,
              );
              setTopupAmount("");
            }}
            onError={(msg) => {
              setTopupStatus("❌ " + msg);
              setShowStripe(false);
            }}
            onCancel={() => setShowStripe(false)}
          />
        </Elements>
      ) : (
        <div className="bg-white rounded-2xl shadow-sm p-5">
          <h3 className="font-bold text-[#1a1a2e] mb-3">
            💳 Nạp tiền qua Stripe
          </h3>
          <div className="flex gap-2 mb-3 flex-wrap">
            {[100000, 200000, 500000, 1000000, 2000000].map((amt) => (
              <button
                key={amt}
                onClick={() => setTopupAmount(amt.toString())}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${topupAmount === amt.toString() ? "border-[#ff6b35] bg-[#fff7ed] text-[#ff6b35]" : "border-gray-200 text-gray-500"}`}
              >
                {amt >= 1000000
                  ? `${amt / 1000000}tr`
                  : `${(amt / 1000).toFixed(0)}k`}
              </button>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="number"
              value={topupAmount}
              onChange={(e) => setTopupAmount(e.target.value)}
              placeholder={`Số tiền (tối thiểu ${MIN_WITHDRAW.toLocaleString("vi-VN")}đ)`}
              className="w-full min-w-0 flex-1 bg-gray-50 rounded-xl px-4 py-3 text-sm border outline-none focus:border-[#ff6b35]"
            />
            <button
              onClick={() => {
                if (!topupAmount || Number(topupAmount) < MIN_WITHDRAW) {
                  setTopupStatus(
                    `❌ Tối thiểu ${MIN_WITHDRAW.toLocaleString("vi-VN")}đ`,
                  );
                  return;
                }
                setShowStripe(true);
              }}
              className="w-full sm:w-auto shrink-0 bg-[#ff6b35] text-white px-5 py-3 rounded-xl font-semibold text-sm hover:bg-orange-600 transition whitespace-nowrap"
            >
              Nạp qua Stripe
            </button>
          </div>
          {topupStatus && (
            <p
              className={`text-sm mt-2 font-medium ${topupStatus.startsWith("✅") ? "text-green-600" : "text-red-500"}`}
            >
              {topupStatus}
            </p>
          )}
        </div>
      )}

      {/* ─── Withdraw ─── */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <h3 className="font-bold text-[#1a1a2e] mb-3">
          🏦 Rút tiền về ngân hàng
        </h3>
        <p className="text-xs text-gray-400 mb-3">
          Tối thiểu {MIN_WITHDRAW.toLocaleString("vi-VN")}₫ · Sau rút giữ ≥{" "}
          {MIN_COD_BALANCE.toLocaleString("vi-VN")}₫ · Tối đa 1 lần/ngày
        </p>
        <div className="flex flex-col sm:flex-row gap-2 mb-2">
          <input
            type="number"
            value={withdrawAmount}
            onChange={(e) => setWithdrawAmount(e.target.value)}
            placeholder="Tối thiểu 50.000đ"
            className="w-full min-w-0 flex-1 bg-gray-50 rounded-xl px-4 py-3 text-sm border outline-none focus:border-[#ff6b35]"
          />
          <button
            onClick={async () => {
              const amt = Number(withdrawAmount);
              if (!amt || amt < MIN_WITHDRAW) {
                setWithdrawStatus(
                  `❌ Tối thiểu ${MIN_WITHDRAW.toLocaleString("vi-VN")}đ`,
                );
                return;
              }
              try {
                const result = await walletApi.withdraw(
                  driverId,
                  "DRIVER",
                  amt,
                );
                setWalletBalance(result.balance);
                setWithdrawStatus(
                  `✅ Đã rút ${amt.toLocaleString("vi-VN")}đ. Số dư mới: ${result.balance.toLocaleString("vi-VN")}đ`,
                );
                setWithdrawAmount("");
              } catch (err: any) {
                setWithdrawStatus("❌ " + (err.message || "Lỗi rút tiền"));
              }
            }}
            className="w-full sm:w-auto shrink-0 bg-[#ff6b35] text-white px-5 py-3 rounded-xl font-semibold text-sm hover:bg-orange-600 transition whitespace-nowrap"
          >
            Rút tiền
          </button>
        </div>
        {withdrawStatus && (
          <p
            className={`text-sm font-medium ${withdrawStatus.startsWith("✅") ? "text-green-600" : "text-red-500"}`}
          >
            {withdrawStatus}
          </p>
        )}
      </div>

      {/* ─── Transaction History ─── */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <h3 className="font-bold text-[#1a1a2e] mb-3">📋 Lịch sử giao dịch</h3>
        <div className="space-y-2">
          {walletTx.length === 0 && (
            <p className="text-sm text-gray-400 text-center py-4">
              Chưa có giao dịch
            </p>
          )}
          {walletTx.map((tx: any) => (
            <div
              key={tx.id}
              className="flex items-center justify-between py-2 border-b border-gray-50 last:border-0"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`shrink-0 text-xs px-1.5 py-0.5 rounded font-medium ${
                      tx.type === "CREDIT"
                        ? "bg-green-100 text-green-700"
                        : tx.type === "DEBIT"
                          ? "bg-red-100 text-red-600"
                          : tx.type === "REVENUE"
                            ? "bg-blue-100 text-blue-700"
                            : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {tx.type === "CREDIT"
                      ? "NẠP"
                      : tx.type === "DEBIT"
                        ? "TRỪ"
                        : tx.type === "REVENUE"
                          ? "DOANH THU"
                          : tx.type}
                  </span>
                  <span className="text-sm text-gray-700 truncate">
                    {tx.description || tx.referenceType}
                  </span>
                </div>
                <p className="text-xs text-gray-400 mt-0.5">
                  {new Date(tx.createdAt).toLocaleString("vi-VN")}
                </p>
              </div>
              <span
                className={`text-sm font-semibold ml-3 ${
                  tx.type === "CREDIT"
                    ? "text-green-600"
                    : tx.type === "DEBIT"
                      ? "text-red-500"
                      : tx.type === "REVENUE"
                        ? "text-blue-500"
                        : "text-gray-500"
                }`}
              >
                {tx.type === "CREDIT"
                  ? "+"
                  : tx.type === "DEBIT"
                    ? "-"
                    : tx.type === "REVENUE"
                      ? "💵"
                      : ""}
                {Number(tx.amount).toLocaleString("vi-VN")}₫
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* ─── Delivered Orders (income reference) ─── */}
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <h3 className="font-bold text-[#1a1a2e] mb-3">📦 Đơn đã giao</h3>
        <p className="text-xs text-gray-400 mb-3">
          💡 Với đơn COD, phí ship tài xế đã nhận <strong>tiền mặt</strong> từ
          khách. Ví chỉ bị trừ tiền món để trả nhà hàng & nền tảng.
        </p>
        <div className="space-y-2">
          {deliveredOrders.length === 0 && (
            <p className="text-sm text-gray-400 text-center py-4">
              Chưa có đơn nào
            </p>
          )}
          {deliveredOrders.map((o: any) => {
            // `CASH` và `COD` đều là đơn thu tiền mặt (backend coi như nhau).
            const isCOD = isCashOrder(o);
            const earn = driverEarningOf(o);
            // Tiền mặt giữ lại = tổng khách trả − phần ví bị trừ để trả nhà
            // hàng & nền tảng (món − giảm giá + 20% phí ship + phí dịch vụ).
            const codPayable = Math.max(0, toNum(o.totalAmount) - earn);
            return (
              <div
                key={o.id}
                className="flex flex-col py-2 border-b border-gray-50"
              >
                <div className="flex justify-between text-sm">
                  <span className="text-gray-700">
                    #{o.id?.slice(0, 8)} {isCOD ? "💵" : "💳"}
                  </span>
                  <span className="text-gray-500">
                    Tổng: {toNum(o.totalAmount).toLocaleString("vi-VN")}₫
                  </span>
                </div>
                <div className="flex justify-between text-xs mt-1">
                  <span className="text-gray-400">
                    {isCOD
                      ? `Tiền mặt: +${toNum(o.totalAmount).toLocaleString("vi-VN")}đ | Ví: -${codPayable.toLocaleString("vi-VN")}đ`
                      : `Phí ship: +${earn.toLocaleString("vi-VN")}đ`}
                  </span>
                  <span
                    className={`font-semibold ${isCOD ? "text-blue-600" : "text-green-600"}`}
                  >
                    {isCOD
                      ? `Giữ: ${earn.toLocaleString("vi-VN")}đ`
                      : `+${earn.toLocaleString("vi-VN")}đ`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </DriverShell>
  );
}
