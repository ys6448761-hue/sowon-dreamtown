/**
 * GET /api/dt/checkin-status?starId=...
 *
 * 목적: 체크인 진행 상태를 조회하여 자동 라우팅 지원
 * 사용처: /checkin?starId=xxx 진입 시 현재 상태 확인
 *
 * 응답: {
 *   status: 'no_data' | 'photo_missing' | 'wish_missing' | 'ready' | 'revealed',
 *   visitorName: string | null,
 *   wishContent: string | null,
 *   wishImageUrl: string | null,
 *   wishImageStatus: 'pending' | 'generating' | 'ready' | 'failed' | 'revealed',
 *   wishImageRevealedAt: string (ISO) | null
 * }
 *
 * 주의: photoUrl은 개인정보 보호를 위해 응답에서 제외 (Phase A Safety, S4)
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serverError, makeRequestId } from "@/lib/apiError";
import { getSignedGetUrl } from "@/lib/r2";
import {
  GUEST_TOKEN_COOKIE_NAME,
  hashGuestToken,
} from "@/lib/utils/guest-identity";

export async function GET(req: NextRequest) {
  const requestId = makeRequestId();
  const starId = req.nextUrl.searchParams.get("starId");

  if (!starId) {
    return NextResponse.json(
      { error: "starId required", request_id: requestId },
      { status: 400 }
    );
  }

  // 소유권 검증: 쿠키 없으면 즉시 401
  const cookieToken = req.cookies.get(GUEST_TOKEN_COOKIE_NAME)?.value;
  if (!cookieToken) {
    return NextResponse.json(
      { error: "unauthorized", request_id: requestId },
      { status: 401 }
    );
  }

  try {
    // DtStar 조회
    const star = await prisma.dtStar.findUnique({
      where: { id: starId },
      select: {
        id: true,
        guestIdentityId: true,
        visitorName: true,
        photoUrl: true, // 상태 판단에만 사용 — 응답에 미포함 (S4)
        wishImageUrl: true,
        wishImageStatus: true,
        wishImageRevealedAt: true,
        wishImageAttempts: true, // PHX-WISHART-011: 횟수 소진 여부 계산용
      },
    });

    if (!star) {
      return NextResponse.json(
        { error: "star not found", request_id: requestId },
        { status: 404 }
      );
    }

    // 레거시 별 (guestIdentityId=null): 소유권 미확인 — 개인정보 반환 불가
    // 이용권 복구 경로(checkin POST)도 guestIdentityId 없는 별은 복구 불가 (UNRESOLVED)
    if (star.guestIdentityId === null) {
      return NextResponse.json({
        status: "no_data",
        visitorName: null,
        wishContent: null,
        wishImageUrl: null,
        wishImageStatus: star.wishImageStatus,
        wishImageRevealedAt: null,
        wishImageAttemptsExhausted: false,
        _legacy: true,
      });
    }

    // guestIdentityId가 있는 별: 소유권 일치 확인
    const tokenHash = hashGuestToken(cookieToken);
    const identity = await prisma.dtGuestIdentity.findUnique({
      where: { tokenHash },
      select: { id: true, expiresAt: true },
    });

    if (!identity || identity.expiresAt <= new Date()) {
      return NextResponse.json(
        { error: "unauthorized", request_id: requestId },
        { status: 401 }
      );
    }

    if (identity.id !== star.guestIdentityId) {
      return NextResponse.json(
        { error: "forbidden", request_id: requestId },
        { status: 403 }
      );
    }

    // 가장 최근 소원 조회
    const latestWish = await prisma.dtWish.findFirst({
      where: { starId },
      orderBy: { createdAt: "desc" },
      select: { content: true },
    });

    // 상태 결정
    let status: "no_data" | "photo_missing" | "wish_missing" | "ready" | "revealed";

    if (!star.photoUrl && !latestWish) {
      status = "no_data";
    } else if (!star.photoUrl) {
      status = "photo_missing";
    } else if (!latestWish) {
      status = "wish_missing";
    } else if (star.wishImageRevealedAt) {
      status = "revealed";
    } else {
      status = "ready";
    }

    // wishart/ prefix → presigned URL (7일 TTL), 그 외는 정적 경로 그대로 반환
    let resolvedWishImageUrl = star.wishImageUrl;
    if (resolvedWishImageUrl?.startsWith("wishart/")) {
      resolvedWishImageUrl = await getSignedGetUrl(resolvedWishImageUrl, 7 * 24 * 60 * 60);
    }

    return NextResponse.json({
      status,
      visitorName: star.visitorName,
      // photoUrl 제외 — 개인 얼굴 사진 key를 소유 확인 없이 반환하지 않음 (S4)
      wishContent: latestWish?.content ?? null,
      wishImageUrl: resolvedWishImageUrl,
      wishImageStatus: star.wishImageStatus,
      wishImageRevealedAt: star.wishImageRevealedAt?.toISOString() ?? null,
      wishImageAttemptsExhausted: star.wishImageAttempts >= 3, // PHX-WISHART-011
    });
  } catch (err) {
    return serverError("dt/checkin-status GET", err, requestId);
  }
}
