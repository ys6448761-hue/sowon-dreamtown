/**
 * GET /api/dt/stars/:id
 * 나의 별 레이어 데이터 — star + currentWish(최신 1개)
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { toKst } from "@/lib/kst";
import {
  GUEST_TOKEN_COOKIE_NAME,
  hashGuestToken,
} from "@/lib/utils/guest-identity";

// KST 날짜 기준 D+N 계산. 생성일 당일 = D+1.
function calcDayCount(createdAt: Date): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  const kstNow = toKst(new Date());
  const kstCreated = toKst(createdAt);
  const nowMidnight = Date.UTC(kstNow.getFullYear(), kstNow.getMonth(), kstNow.getDate());
  const createdMidnight = Date.UTC(kstCreated.getFullYear(), kstCreated.getMonth(), kstCreated.getDate());
  return Math.max(1, Math.floor((nowMidnight - createdMidnight) / msPerDay) + 1);
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const star = await prisma.dtStar.findUnique({
      where: { id },
      select: {
        id: true,
        guestIdentityId: true,
        starName: true,
        createdAt: true,
        starStage: true,
      },
    });

    if (!star) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }

    // 소원 원문은 소유자만 조회 가능
    let currentWish: { id: string; content: string } | null = null;
    const cookieToken = req.cookies.get(GUEST_TOKEN_COOKIE_NAME)?.value;

    if (cookieToken && star.guestIdentityId !== null) {
      const tokenHash = hashGuestToken(cookieToken);
      const identity = await prisma.dtGuestIdentity.findUnique({
        where: { tokenHash },
        select: { id: true, expiresAt: true },
      });

      if (identity && identity.expiresAt > new Date() && identity.id === star.guestIdentityId) {
        currentWish = await prisma.dtWish.findFirst({
          where: { starId: id },
          orderBy: { createdAt: "desc" },
          select: { id: true, content: true },
        });
      }
    }

    return NextResponse.json({
      id: star.id,
      starName: star.starName,
      createdAt: star.createdAt.toISOString().slice(0, 10),
      dayCount: calcDayCount(star.createdAt),
      starStage: star.starStage,
      currentWish,
    });
  } catch (err) {
    console.error("[dt/stars] GET error:", err);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
