/**
 * PHX-WISHART-014 — 별빛항로 이용권 관리 API (Admin 전용)
 *
 * POST /api/admin/dt/vouchers — 주문 등록 + 이용권 N개 발급
 *   body: { channel, hotelCode, quantity, orderRef? }
 *   response: { orderId, vouchers: [{ id, code, expiresAt }] }
 *   ⚠️ 코드 원문은 이 응답에서만 제공 — 이후 조회 불가
 *
 * GET /api/admin/dt/vouchers?orderId=xxx — 이용권 목록 (코드 원문 미포함)
 *
 * PATCH /api/admin/dt/vouchers — 이용권 취소
 *   body: { voucherId, action: "cancel" }
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { isAdminSession } from "@/lib/admin";
import {
  generateVoucherCode,
  hashVoucherCode,
  VOUCHER_EXPIRY_DAYS,
} from "@/lib/utils/voucher";

async function requireAdmin() {
  const session = await auth();
  if (!session?.user) {
    return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) as NextResponse, session: null };
  }
  if (!isAdminSession(session)) {
    return { denied: NextResponse.json({ error: "Forbidden" }, { status: 403 }) as NextResponse, session: null };
  }
  return { denied: null, session };
}

// POST — 주문 등록 + 이용권 N개 발급
export async function POST(req: NextRequest) {
  const { denied, session } = await requireAdmin();
  if (denied) return denied;

  let body: { channel?: unknown; hotelCode?: unknown; quantity?: unknown; orderRef?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  const hotelCode = typeof body.hotelCode === "string" ? body.hotelCode.trim() : "";
  const quantity = typeof body.quantity === "number" ? Math.floor(body.quantity) : 0;
  const orderRef = typeof body.orderRef === "string" ? body.orderRef.trim() || null : null;

  if (!channel) return NextResponse.json({ error: "channel required" }, { status: 400 });
  if (!hotelCode) return NextResponse.json({ error: "hotelCode required" }, { status: 400 });
  if (quantity < 1 || quantity > 100) {
    return NextResponse.json({ error: "quantity must be 1–100" }, { status: 400 });
  }

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + VOUCHER_EXPIRY_DAYS);

  // 코드 원문 생성 (응답에만 포함, DB에 저장하지 않음)
  const plainCodes: string[] = [];
  for (let i = 0; i < quantity; i++) {
    plainCodes.push(generateVoucherCode());
  }

  const createdBy = session!.user!.name ?? "admin";

  const { order, vouchers } = await prisma.$transaction(async (tx) => {
    const order = await tx.dtWishartOrder.create({
      data: {
        channel,
        hotelCode,
        quantity,
        orderRef,
        createdBy,
        status: "active",
      },
    });

    const vouchers = await Promise.all(
      plainCodes.map((code) =>
        tx.dtWishartVoucher.create({
          data: {
            orderId: order.id,
            codeHash: hashVoucherCode(code),
            expiresAt,
            status: "unused",
          },
          select: { id: true, status: true, expiresAt: true, createdAt: true },
        })
      )
    );

    return { order, vouchers };
  });

  console.log("EVENT: wishart_vouchers_issued", {
    orderId: order.id,
    quantity,
    hotelCode,
    channel,
    adminName: createdBy,
    timestamp: new Date().toISOString(),
  });

  // 코드 원문을 voucher ID와 함께 반환 (이 응답에서만 볼 수 있음)
  const result = vouchers.map((v, i) => ({
    id: v.id,
    code: plainCodes[i], // ← 원문: 발급 직후 1회만 제공
    expiresAt: v.expiresAt.toISOString(),
    status: v.status,
  }));

  return NextResponse.json({
    orderId: order.id,
    hotelCode,
    channel,
    quantity,
    expiresAt: expiresAt.toISOString(),
    vouchers: result,
  });
}

// GET — 주문별 이용권 목록 (코드 원문 미포함)
export async function GET(req: NextRequest) {
  const { denied } = await requireAdmin();
  if (denied) return denied;

  const orderId = req.nextUrl.searchParams.get("orderId");

  if (orderId) {
    const order = await prisma.dtWishartOrder.findUnique({
      where: { id: orderId },
      include: {
        vouchers: {
          select: {
            id: true,
            status: true,
            expiresAt: true,
            usedAt: true,
            cancelledAt: true,
            starId: true,
            createdAt: true,
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!order) return NextResponse.json({ error: "order not found" }, { status: 404 });
    return NextResponse.json({ order });
  }

  // 전체 주문 목록 (최신 순, 최대 50건)
  const orders = await prisma.dtWishartOrder.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      _count: { select: { vouchers: true } },
      vouchers: {
        where: { status: "used" },
        select: { id: true },
      },
    },
  });

  const result = orders.map((o) => ({
    id: o.id,
    channel: o.channel,
    hotelCode: o.hotelCode,
    quantity: o.quantity,
    orderRef: o.orderRef,
    status: o.status,
    createdAt: o.createdAt.toISOString(),
    createdBy: o.createdBy,
    totalVouchers: o._count.vouchers,
    usedVouchers: o.vouchers.length,
  }));

  return NextResponse.json({ orders: result });
}

// PATCH — 이용권 취소 (F4: completed 이용권도 취소 기록 가능, 기존 작품 자동 삭제 금지)
export async function PATCH(req: NextRequest) {
  const { denied, session } = await requireAdmin();
  if (denied) return denied;

  let body: { voucherId?: unknown; action?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const voucherId = typeof body.voucherId === "string" ? body.voucherId.trim() : "";
  const action = typeof body.action === "string" ? body.action.trim() : "";

  if (!voucherId) return NextResponse.json({ error: "voucherId required" }, { status: 400 });
  if (action !== "cancel") return NextResponse.json({ error: "action must be 'cancel'" }, { status: 400 });

  const voucher = await prisma.dtWishartVoucher.findUnique({ where: { id: voucherId } });
  if (!voucher) return NextResponse.json({ error: "voucher not found" }, { status: 404 });
  if (voucher.status === "cancelled") {
    return NextResponse.json({ voucher: { id: voucher.id, status: voucher.status } });
  }

  const updated = await prisma.dtWishartVoucher.update({
    where: { id: voucherId },
    data: { status: "cancelled", cancelledAt: new Date() },
    select: { id: true, status: true, cancelledAt: true, starId: true },
  });

  console.log("EVENT: wishart_voucher_cancelled", {
    voucherId: updated.id,
    starId: updated.starId,
    adminName: session!.user!.name,
    timestamp: new Date().toISOString(),
  });

  // F4: 기존 작품(star) 자동 삭제 금지 — starId 연결 유지, 작품 감상 권한 보존
  return NextResponse.json({ voucher: updated });
}
