"use client";

/**
 * PHX-WISHART-014 — 별빛항로 이용권 관리 화면 (Admin 전용)
 *
 * - 주문 등록 + 이용권 N개 발급 (코드 원문은 발급 직후 1회만 표시)
 * - 주문 목록 + 이용권 사용 현황 조회
 * - 이용권 취소
 */

import { useState, useCallback } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { isAdminSession } from "@/lib/admin";
import AdminGithubSignIn from "@/components/admin/AdminGithubSignIn";

type IssuedVoucher = { id: string; code: string; expiresAt: string; status: string };

type OrderSummary = {
  id: string;
  channel: string;
  hotelCode: string;
  quantity: number;
  orderRef: string | null;
  status: string;
  createdAt: string;
  createdBy: string;
  totalVouchers: number;
  usedVouchers: number;
};

type VoucherDetail = {
  id: string;
  status: string;
  expiresAt: string;
  usedAt: string | null;
  cancelledAt: string | null;
  starId: string | null;
  createdAt: string;
};

const HOTEL_OPTIONS = [
  { value: "kenny", label: "케니호텔" },
  { value: "ramada", label: "라마다 여수" },
  { value: "other", label: "기타" },
];

const CHANNEL_OPTIONS = [
  { value: "smartstore", label: "스마트스토어" },
  { value: "commerce", label: "자체 커머스" },
  { value: "other", label: "기타" },
];

const STATUS_LABEL: Record<string, string> = {
  unused: "미사용",
  used: "사용됨",
  cancelled: "취소됨",
  refunded: "환불됨",
};

export default function VoucherAdminPage() {
  const { data: session, status: sessionStatus } = useSession();
  const admin = sessionStatus !== "loading" && isAdminSession(session);

  // 발급 폼
  const [channel, setChannel] = useState("smartstore");
  const [hotelCode, setHotelCode] = useState("kenny");
  const [quantity, setQuantity] = useState(1);
  const [orderRef, setOrderRef] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState("");
  const [issuedResult, setIssuedResult] = useState<{ orderId: string; vouchers: IssuedVoucher[]; expiresAt: string } | null>(null);

  // 주문 목록
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [ordersLoaded, setOrdersLoaded] = useState(false);

  // 주문 상세
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<VoucherDetail[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // 취소
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState("");

  const fetchOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const res = await fetch("/api/admin/dt/vouchers");
      if (res.ok) {
        const data = await res.json();
        setOrders(data.orders ?? []);
        setOrdersLoaded(true);
      }
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  const fetchOrderDetail = async (orderId: string) => {
    setLoadingDetail(true);
    setSelectedOrder(orderId);
    try {
      const res = await fetch(`/api/admin/dt/vouchers?orderId=${orderId}`);
      if (res.ok) {
        const data = await res.json();
        setOrderDetail(data.order?.vouchers ?? []);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (issuing) return;
    setIssueError("");
    setIssuedResult(null);
    setIssuing(true);
    try {
      const res = await fetch("/api/admin/dt/vouchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          hotelCode,
          quantity,
          orderRef: orderRef.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIssueError(data.error ?? "발급에 실패했습니다.");
        return;
      }
      setIssuedResult({ orderId: data.orderId, vouchers: data.vouchers, expiresAt: data.expiresAt });
      setOrderRef("");
      setOrdersLoaded(false); // 목록 갱신 필요 표시
    } catch {
      setIssueError("네트워크 오류가 발생했습니다.");
    } finally {
      setIssuing(false);
    }
  };

  const handleCancel = async (voucherId: string) => {
    if (cancelling) return;
    setCancelError("");
    setCancelling(voucherId);
    try {
      const res = await fetch("/api/admin/dt/vouchers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voucherId, action: "cancel" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCancelError((data as { error?: string }).error ?? "취소에 실패했습니다.");
        return;
      }
      // 상세 목록 갱신
      if (selectedOrder) fetchOrderDetail(selectedOrder);
    } catch {
      setCancelError("네트워크 오류가 발생했습니다.");
    } finally {
      setCancelling(null);
    }
  };

  const copyAllCodes = () => {
    if (!issuedResult) return;
    const text = issuedResult.vouchers.map((v) => v.code).join("\n");
    navigator.clipboard.writeText(text).catch(() => {});
  };

  if (sessionStatus === "loading") {
    return <p className="py-12 text-center text-gray-400">...</p>;
  }
  if (!admin) {
    return (
      <main className="py-12 text-center">
        <p className="text-lg font-medium text-red-600">접근 권한이 없습니다</p><AdminGithubSignIn />
      </main>
    );
  }

  return (
    <main className="max-w-2xl mx-auto px-4 py-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold">별빛항로 이용권 관리</h1>
        <Link href="/admin" className="text-sm text-purple-600 hover:underline">← Admin 홈</Link>
      </div>

      {/* ── 이용권 발급 ── */}
      <section className="mb-8 rounded-xl border border-purple-200 p-5">
        <h2 className="mb-4 font-semibold text-gray-800">이용권 발급</h2>
        <form onSubmit={handleIssue} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-gray-500">호텔</label>
              <select
                value={hotelCode}
                onChange={(e) => setHotelCode(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm focus:border-purple-400 focus:outline-none"
              >
                {HOTEL_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">판매 채널</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm focus:border-purple-400 focus:outline-none"
              >
                {CHANNEL_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-gray-500">구매 인원수 (이용권 수량)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Math.min(100, parseInt(e.target.value) || 1)))}
                className="w-full rounded-lg border px-3 py-2 text-sm focus:border-purple-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">주문 식별자 (선택 — PII 제외)</label>
              <input
                type="text"
                value={orderRef}
                onChange={(e) => setOrderRef(e.target.value)}
                placeholder="예: SS-20261110-001"
                className="w-full rounded-lg border px-3 py-2 text-sm focus:border-purple-400 focus:outline-none"
              />
            </div>
          </div>

          <p className="text-xs text-gray-400">
            이용권 {quantity}개 발급 · 유효기간 30일 · 1인 1이용권 1작품
          </p>

          {issueError && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{issueError}</p>
          )}

          <button
            type="submit"
            disabled={issuing}
            className="w-full rounded-full bg-purple-500 py-2.5 text-sm font-medium text-white hover:bg-purple-600 disabled:opacity-50"
          >
            {issuing ? "발급 중…" : `이용권 ${quantity}개 발급`}
          </button>
        </form>
      </section>

      {/* ── 발급 결과 — 코드 원문은 여기서만 표시 ── */}
      {issuedResult && (
        <section className="mb-8 rounded-xl border border-green-200 bg-green-50 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-green-800">발급 완료 — 코드를 지금 복사하세요</h2>
            <button
              onClick={copyAllCodes}
              className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700"
            >
              전체 복사
            </button>
          </div>
          <p className="mb-3 text-xs text-green-700">
            주문 ID: <code className="font-mono">{issuedResult.orderId}</code> ·
            유효기간: {new Date(issuedResult.expiresAt).toLocaleDateString("ko-KR")}까지
          </p>
          <p className="mb-3 text-xs font-semibold text-amber-700">
            ⚠️ 코드 원문은 이 화면에서만 표시됩니다. 이후 조회 불가.
          </p>
          <div className="space-y-2">
            {issuedResult.vouchers.map((v, i) => (
              <div key={v.id} className="flex items-center justify-between rounded-lg bg-white px-3 py-2">
                <span className="text-xs text-gray-400">{i + 1}번</span>
                <code className="font-mono text-sm font-bold tracking-widest text-gray-800">
                  {v.code}
                </code>
                <button
                  onClick={() => navigator.clipboard.writeText(v.code).catch(() => {})}
                  className="text-xs text-purple-500 hover:text-purple-700"
                >
                  복사
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── 주문 목록 ── */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold text-gray-800">주문 목록</h2>
          <button
            onClick={fetchOrders}
            disabled={loadingOrders}
            className="rounded-lg border border-purple-300 px-3 py-1.5 text-sm text-purple-600 hover:bg-purple-50 disabled:opacity-50"
          >
            {loadingOrders ? "로딩 중…" : ordersLoaded ? "새로고침" : "목록 불러오기"}
          </button>
        </div>

        {ordersLoaded && orders.length === 0 && (
          <p className="py-8 text-center text-sm text-gray-400">발급된 주문이 없습니다</p>
        )}

        <div className="space-y-3">
          {orders.map((order) => (
            <div key={order.id} className="rounded-xl border p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-gray-800">
                    {HOTEL_OPTIONS.find((o) => o.value === order.hotelCode)?.label ?? order.hotelCode}
                    <span className="ml-2 text-xs text-gray-400">
                      {CHANNEL_OPTIONS.find((o) => o.value === order.channel)?.label ?? order.channel}
                    </span>
                  </p>
                  {order.orderRef && (
                    <p className="text-xs text-gray-400">{order.orderRef}</p>
                  )}
                  <p className="mt-0.5 text-xs text-gray-400">
                    발급: {order.createdBy} · {new Date(order.createdAt).toLocaleDateString("ko-KR")}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-medium text-gray-800">
                    {order.usedVouchers} / {order.totalVouchers}
                    <span className="text-xs font-normal text-gray-400"> 사용</span>
                  </p>
                  <span className={`text-xs rounded px-1.5 py-0.5 ${order.status === "active" ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"}`}>
                    {order.status}
                  </span>
                </div>
              </div>

              <button
                onClick={() => fetchOrderDetail(order.id)}
                className="mt-3 text-xs text-purple-600 hover:underline"
              >
                이용권 상세 보기
              </button>

              {/* 이용권 상세 */}
              {selectedOrder === order.id && (
                <div className="mt-3 border-t pt-3">
                  {loadingDetail ? (
                    <p className="text-xs text-gray-400">로딩 중…</p>
                  ) : (
                    <>
                      {cancelError && (
                        <p className="mb-2 text-xs text-red-500">{cancelError}</p>
                      )}
                      <div className="space-y-1.5">
                        {orderDetail.map((v, i) => (
                          <div key={v.id} className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-gray-400">{i + 1}</span>
                            <span className={`rounded px-1.5 py-0.5 font-medium ${
                              v.status === "unused" ? "bg-blue-50 text-blue-700" :
                              v.status === "used" ? "bg-green-50 text-green-700" :
                              "bg-gray-100 text-gray-500"
                            }`}>
                              {STATUS_LABEL[v.status] ?? v.status}
                            </span>
                            {v.usedAt && (
                              <span className="text-gray-400">사용: {new Date(v.usedAt).toLocaleDateString("ko-KR")}</span>
                            )}
                            {v.starId && (
                              <code className="font-mono text-gray-400 truncate max-w-[80px]">{v.starId.slice(0, 8)}</code>
                            )}
                            <span className="text-gray-300">만료: {new Date(v.expiresAt).toLocaleDateString("ko-KR")}</span>
                            {v.status === "unused" && (
                              <button
                                onClick={() => handleCancel(v.id)}
                                disabled={cancelling === v.id}
                                className="text-red-400 hover:text-red-600 disabled:opacity-40"
                              >
                                취소
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
