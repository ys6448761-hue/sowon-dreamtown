/**
 * CHECKIN-001 / CHECKIN-002: QR 체크인 API
 * POST /api/checkin
 *
 * 입력: multipart/form-data { name, phone?, photo, wish }
 * 처리:
 *   1. 정면사진 → Cloudflare R2 (private bucket) 업로드
 *   2. GuestIdentity 생성 + DtStar + DtWish + DtJournal 트랜잭션
 *   3. 소원그림 배정 (사전 생성 이미지 pool → starId 결정론적 배정, 비공개)
 * 산출물: { success, starId }
 * 주의: photoUrl 필드에 R2 object key(경로)를 저장. 외부 URL 아님.
 */

import { NextRequest, NextResponse } from "next/server";
import { uploadToR2 } from "@/lib/r2";
import { prisma } from "@/lib/prisma";
import { sanitizeText } from "@/lib/sanitize";
import { serverError, makeRequestId } from "@/lib/apiError";
import { DAY_ZERO_JOURNAL } from "@/lib/utils/day-zero-journal";
import {
  GUEST_TOKEN_COOKIE_NAME,
  GUEST_TOKEN_MAX_AGE_SECONDS,
  generateGuestToken,
  hashGuestToken,
  calculateGuestIdentityExpiry,
} from "@/lib/utils/guest-identity";
import { logCheckinEvent } from "@/lib/utils/checkin-events";
import { runWishartGeneration } from "@/lib/wishart/run-generation";
import { checkPin, getClientIp } from "@/lib/utils/pin-guard";
import {
  hashVoucherCode,
  checkVoucherRateLimit,
  recordVoucherFailure,
  clearVoucherAttempts,
} from "@/lib/utils/voucher";

const NAME_MAX = 50;
const PHONE_MAX = 20;
const WISH_MAX = 200;
const PHOTO_MAX_BYTES = 20 * 1024 * 1024; // 20MB — frontend optimizePhoto() post-compress limit
const ALLOWED_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function POST(req: NextRequest) {
  const requestId = makeRequestId();

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "invalid form data", request_id: requestId },
      { status: 400 },
    );
  }

  const rawName = form.get("name");
  const rawPhone = form.get("phone");
  const rawWish = form.get("wish");
  const photo = form.get("photo");

  const name = typeof rawName === "string" ? sanitizeText(rawName) : "";
  const phone =
    typeof rawPhone === "string" && rawPhone.trim().length > 0
      ? sanitizeText(rawPhone.trim())
      : null;
  const wish = typeof rawWish === "string" ? sanitizeText(rawWish) : "";

  if (!name || name.length > NAME_MAX) {
    return NextResponse.json(
      { error: "name required (1~50자)", request_id: requestId },
      { status: 400 },
    );
  }
  if (phone && phone.length > PHONE_MAX) {
    return NextResponse.json(
      { error: "phone too long (max 20자)", request_id: requestId },
      { status: 400 },
    );
  }
  if (!wish || wish.length > WISH_MAX) {
    return NextResponse.json(
      { error: "wish required (1~200자)", request_id: requestId },
      { status: 400 },
    );
  }
  if (!(photo instanceof File) || photo.size === 0) {
    return NextResponse.json(
      { error: "photo required", request_id: requestId },
      { status: 400 },
    );
  }
  if (photo.size > PHOTO_MAX_BYTES) {
    return NextResponse.json(
      { error: "photo too large (max 8MB)", request_id: requestId },
      { status: 400 },
    );
  }
  const ext = ALLOWED_MIME[photo.type];
  if (!ext) {
    return NextResponse.json(
      { error: "unsupported photo type (jpeg/png/webp only)", request_id: requestId },
      { status: 400 },
    );
  }

  try {
    const existingToken = req.cookies.get(GUEST_TOKEN_COOKIE_NAME)?.value;

    // ── Deduplication guard ──────────────────────────────────────────────────
    // 동일 GuestIdentity에 DtStar가 이미 존재하면 R2 업로드 없이 기존 별을 반환한다.
    // 선택 기준: createdAt DESC 첫 번째 — /api/dt/me/star 와 동일 (DT-MVP-001).
    if (existingToken !== undefined) {
      const tokenHash = hashGuestToken(existingToken);
      const existingIdentity = await prisma.dtGuestIdentity.findUnique({
        where: { tokenHash },
      });
      if (existingIdentity && existingIdentity.expiresAt > new Date()) {
        const existingStar = await prisma.dtStar.findFirst({
          where: { guestIdentityId: existingIdentity.id },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            wishImageStatus: true,
            wishImageUrl: true,
            photoUrl: true,
            _count: { select: { wishes: true } },
          },
        });
        if (existingStar) {
          // AI 완료 상태: 동일 GuestIdentity 아래 신규 별 생성 허용
          // ready / revealed / Phase A 정적 이미지 → fall through to new star creation
          const isAiComplete =
            existingStar.wishImageStatus === "ready" ||
            existingStar.wishImageStatus === "revealed" ||
            existingStar.wishImageUrl?.startsWith("/images/");

          // 실제 재개 가능 조건:
          // 1. AI가 아직 완료되지 않았고 (pending / generating / failed)
          // 2. photoUrl이 있고 (R2 업로드 + DB 트랜잭션이 실제로 완료된 별)
          // 3. DtWish가 존재함 (소원이 실제로 저장된 별)
          // 위 조건 미충족 시 zombie star로 간주 → 신규 별 생성 허용
          const shouldResume =
            !isAiComplete &&
            !!existingStar.photoUrl &&
            existingStar._count.wishes > 0;

          if (shouldResume) {
            await prisma.dtGuestIdentity.update({
              where: { id: existingIdentity.id },
              data: {
                lastUsedAt: new Date(),
                expiresAt: calculateGuestIdentityExpiry(new Date()),
              },
            });
            logCheckinEvent({ event: "checkin_resumed", starId: existingStar.id, requestId });

            const resumeResponse = NextResponse.json({
              success: true,
              starId: existingStar.id,
              isResuming: true,
            });
            resumeResponse.cookies.set(GUEST_TOKEN_COOKIE_NAME, existingToken, {
              httpOnly: true,
              secure: process.env.NODE_ENV === "production",
              sameSite: "lax",
              path: "/",
              maxAge: GUEST_TOKEN_MAX_AGE_SECONDS,
            });
            return resumeResponse;
          }

          // PHX-WISHART-011: 1작품 정책 — 동일 identity에 완성 작품 존재 → 신규 생성 차단
          // 기존 별로 돌아가게 함 (isResuming: true → fetchCheckinStatus → Step 7)
          if (isAiComplete) {
            await prisma.dtGuestIdentity.update({
              where: { id: existingIdentity.id },
              data: {
                lastUsedAt: new Date(),
                expiresAt: calculateGuestIdentityExpiry(new Date()),
              },
            });
            logCheckinEvent({ event: "checkin_resumed", starId: existingStar.id, requestId });
            const redirectResponse = NextResponse.json({
              success: true,
              starId: existingStar.id,
              isResuming: true,
            });
            redirectResponse.cookies.set(GUEST_TOKEN_COOKIE_NAME, existingToken, {
              httpOnly: true,
              secure: process.env.NODE_ENV === "production",
              sameSite: "lax",
              path: "/",
              maxAge: GUEST_TOKEN_MAX_AGE_SECONDS,
            });
            return redirectResponse;
          }
        }
      }
    }

    // ── 이용권 게이트 — PHX-WISHART-014 (voucherCode 우선) ───────────────────
    // voucherCode 제공 시 이용권 검증. PIN 방식보다 먼저 평가.
    // shouldResume/isAiComplete 경로는 이미 반환됨 → 여기는 신규 생성 전용.
    const clientIp = getClientIp(req);
    const rawVoucherCode = form.get("voucherCode");
    const voucherCode = typeof rawVoucherCode === "string" ? rawVoucherCode.trim().toUpperCase() : null;

    let pendingVoucherId: string | null = null; // 트랜잭션에서 사용할 이용권 ID

    if (voucherCode) {
      const rateResult = checkVoucherRateLimit(clientIp);
      if (rateResult === "rate_limited") {
        return NextResponse.json(
          { error: "너무 많이 시도했습니다. 잠시 후 다시 시도해 주세요.", request_id: requestId },
          { status: 429 },
        );
      }

      const codeHash = hashVoucherCode(voucherCode);
      const voucher = await prisma.dtWishartVoucher.findUnique({
        where: { codeHash },
        select: { id: true, status: true, expiresAt: true, starId: true },
      });

      if (!voucher) {
        recordVoucherFailure(clientIp);
        return NextResponse.json(
          { error: "이용번호를 찾을 수 없습니다. 다시 확인해 주세요.", request_id: requestId },
          { status: 403 },
        );
      }

      if (voucher.status === "cancelled" || voucher.status === "refunded") {
        recordVoucherFailure(clientIp);
        return NextResponse.json(
          { error: "사용할 수 없는 이용권입니다. DreamTown 운영팀에 문의해 주세요.", request_id: requestId },
          { status: 403 },
        );
      }

      if (voucher.expiresAt < new Date()) {
        recordVoucherFailure(clientIp);
        return NextResponse.json(
          { error: "유효기간이 만료된 이용권입니다. DreamTown 운영팀에 문의해 주세요.", request_id: requestId },
          { status: 403 },
        );
      }

      if (voucher.status === "used") {
        // 기기 변경 복구: 동일 이용권으로 기존 별을 다시 찾아줌
        if (voucher.starId) {
          const linkedStar = await prisma.dtStar.findUnique({
            where: { id: voucher.starId },
            select: { id: true, guestIdentityId: true },
          });
          if (linkedStar?.guestIdentityId) {
            // 새 기기에 쿠키 재발급 (기존 identity의 token을 교체)
            const newToken = generateGuestToken();
            await prisma.dtGuestIdentity.update({
              where: { id: linkedStar.guestIdentityId },
              data: {
                tokenHash: hashGuestToken(newToken),
                lastUsedAt: new Date(),
                expiresAt: calculateGuestIdentityExpiry(new Date()),
              },
            });
            logCheckinEvent({ event: "checkin_resumed", starId: linkedStar.id, requestId });
            clearVoucherAttempts(clientIp);
            const recoveryResponse = NextResponse.json({
              success: true,
              starId: linkedStar.id,
              isResuming: true,
            });
            recoveryResponse.cookies.set(GUEST_TOKEN_COOKIE_NAME, newToken, {
              httpOnly: true,
              secure: process.env.NODE_ENV === "production",
              sameSite: "lax",
              path: "/",
              maxAge: GUEST_TOKEN_MAX_AGE_SECONDS,
            });
            return recoveryResponse;
          }
        }
        // used + starId null: 이상 상태 (운영팀 개입 필요)
        return NextResponse.json(
          { error: "이미 사용된 이용권입니다. DreamTown 운영팀에 문의해 주세요.", request_id: requestId },
          { status: 403 },
        );
      }

      // unused + 유효 → 트랜잭션에서 원자적으로 사용 처리
      clearVoucherAttempts(clientIp);
      pendingVoucherId = voucher.id;

    } else {
      // ── PIN 게이트 — 이용권 미제공 시 기존 PIN 방식 (F3: PIN 제거 전까지 유지) ──
      const rawPin = form.get("pin");
      const pin = typeof rawPin === "string" ? rawPin.trim() : null;
      const pinResult = checkPin(pin, clientIp);
      if (pinResult === "not_configured" && !pendingVoucherId) {
        // 이용권도 PIN도 없음 → 접근 차단
        return NextResponse.json(
          { error: "service unavailable", request_id: requestId },
          { status: 503 },
        );
      }
      if (pinResult === "rate_limited") {
        return NextResponse.json(
          { error: "너무 많이 시도했습니다. 잠시 후 다시 시도해 주세요.", request_id: requestId },
          { status: 429 },
        );
      }
      if (pinResult === "wrong") {
        return NextResponse.json(
          { error: "확인번호가 올바르지 않습니다.", request_id: requestId },
          { status: 403 },
        );
      }
    }

    // ── 신규 별 생성 ─────────────────────────────────────────────────────────
    // starId를 트랜잭션 전에 결정 → R2 object key에 사용
    const newStarId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const photoKey = `checkin/${newStarId}/${fileId}.${ext}`;
    const buffer = Buffer.from(await photo.arrayBuffer());

    // R2 업로드: DB 트랜잭션 전에 먼저 실행.
    // DB 실패 시 R2에 고아 객체가 남을 수 있으나 파일럿 규모(20인)에서 수용 가능.
    await uploadToR2(photoKey, buffer, photo.type);
    logCheckinEvent({ event: "portrait_uploaded", requestId });

    let starId: string;
    let tokenForCookie: string;

    ({ starId, tokenForCookie } = await prisma.$transaction(async (tx) => {
      const now = new Date();
      let identityId: string;
      let tokenForCookie: string;

      if (existingToken !== undefined) {
        const tokenHash = hashGuestToken(existingToken);
        const existing = await tx.dtGuestIdentity.findUnique({ where: { tokenHash } });

        if (existing && existing.expiresAt > now) {
          await tx.dtGuestIdentity.update({
            where: { id: existing.id },
            data: { lastUsedAt: now, expiresAt: calculateGuestIdentityExpiry(now) },
          });
          identityId = existing.id;
          tokenForCookie = existingToken;
        } else {
          const newToken = generateGuestToken();
          const created = await tx.dtGuestIdentity.create({
            data: {
              id: crypto.randomUUID(),
              tokenHash: hashGuestToken(newToken),
              expiresAt: calculateGuestIdentityExpiry(now),
              lastUsedAt: now,
            },
          });
          identityId = created.id;
          tokenForCookie = newToken;
        }
      } else {
        const newToken = generateGuestToken();
        const created = await tx.dtGuestIdentity.create({
          data: {
            id: crypto.randomUUID(),
            tokenHash: hashGuestToken(newToken),
            expiresAt: calculateGuestIdentityExpiry(now),
            lastUsedAt: now,
          },
        });
        identityId = created.id;
        tokenForCookie = newToken;
      }

      await tx.dtStar.create({
        data: {
          id: newStarId,
          userId: "anonymous",
          starName: "나의 별",
          visitorName: name,
          photoUrl: photoKey, // R2 object key 저장 (공개 URL 아님)
          phone,
          // wishImageUrl: null (기본값), wishImageStatus: "pending" (기본값)
          wishImageAttempts: 1, // PHX-WISHART-011: 최초 생성 = 시도 1회 차감
          dayCount: 1,
          starStage: 1,
          guestIdentityId: identityId,
        },
      });

      // PHX-WISHART-014: 이용권 원자적 사용 처리
      // WHERE status=unused AND id=pendingVoucherId → CAS (동시 사용 차단)
      if (pendingVoucherId) {
        const updateResult = await tx.dtWishartVoucher.updateMany({
          where: { id: pendingVoucherId, status: "unused" },
          data: { status: "used", usedAt: now, starId: newStarId },
        });
        if (updateResult.count === 0) {
          // 동시 요청에서 이미 사용됨 → 트랜잭션 롤백
          throw new Error("VOUCHER_CONCURRENT_USE");
        }
      }

      await tx.dtWish.create({
        data: {
          id: crypto.randomUUID(),
          starId: newStarId,
          content: wish,
        },
      });

      await tx.dtJournal.create({
        data: {
          id: crypto.randomUUID(),
          starId: newStarId,
          ...DAY_ZERO_JOURNAL,
        },
      });

      return { starId: newStarId, tokenForCookie };
    }));

    logCheckinEvent({ event: "star_created", starId, requestId });
    logCheckinEvent({ event: "checkin_completed", starId, requestId });

    if (process.env.OPENAI_API_KEY) {
      logCheckinEvent({ event: "wish_image_generation_started", starId, requestId });
      void runWishartGeneration(starId, buffer, wish, photo.type);
    } else {
      // API Key 미설정 — pending 고착 방지: 즉시 failed로 전환
      void prisma.dtStar.update({
        where: { id: starId },
        data: { wishImageStatus: "failed" },
      }).catch(() => {});
    }

    const response = NextResponse.json({ success: true, starId });

    response.cookies.set(GUEST_TOKEN_COOKIE_NAME, tokenForCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: GUEST_TOKEN_MAX_AGE_SECONDS,
    });

    return response;
  } catch (err) {
    if (err instanceof Error && err.message === "VOUCHER_CONCURRENT_USE") {
      return NextResponse.json(
        { error: "이미 사용된 이용권입니다. DreamTown 운영팀에 문의해 주세요.", request_id: requestId },
        { status: 409 },
      );
    }
    return serverError("checkin POST", err, requestId);
  }
}
