/**
 * PHX-WISHART-014-RESUME Phase 1 — Access Control Tests
 *
 * Scope:
 *   1. GET /api/dt/checkin-status — ownership gate
 *   2. GET /api/dt/stars/:id — public vs. private field split
 *
 * Mocking: Prisma + R2 getSignedGetUrl (외부 의존 없음)
 * DB: 불필요 (모킹)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { randomBytes, randomUUID } from "crypto";

// ── Module Mocks ──────────────────────────────────────────────────────────────

vi.mock("@/lib/prisma", () => ({
  prisma: {
    dtGuestIdentity: { findUnique: vi.fn() },
    dtStar: { findUnique: vi.fn() },
    dtWish: { findFirst: vi.fn() },
  },
}));

vi.mock("@/lib/r2", () => ({
  getSignedGetUrl: vi.fn(),
}));

vi.mock("@/lib/apiError", () => ({
  makeRequestId: () => "test-req-id",
  serverError: (_ctx: string, _err: unknown, _rid: string) =>
    new Response(JSON.stringify({ error: "INTERNAL_ERROR" }), { status: 500 }),
}));

// ── Imports (after mocks) ─────────────────────────────────────────────────────

import { prisma } from "@/lib/prisma";
import { getSignedGetUrl } from "@/lib/r2";
import { hashGuestToken } from "@/lib/utils/guest-identity";
import { GUEST_TOKEN_COOKIE_NAME } from "@/lib/utils/guest-identity";
import { GET as checkinStatusGET } from "@/app/api/dt/checkin-status/route";
import { GET as starsGET } from "@/app/api/dt/stars/[id]/route";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeToken() {
  return randomBytes(32).toString("base64url");
}
function makeId() {
  return randomUUID();
}

function makeGetRequest(url: string, cookies?: Record<string, string>): NextRequest {
  const headers = new Headers();
  if (cookies) {
    headers.set(
      "Cookie",
      Object.entries(cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join("; ")
    );
  }
  return new NextRequest(new URL(url, "http://localhost"), { method: "GET", headers });
}

function makeStarRow(overrides: {
  id?: string;
  guestIdentityId?: string | null;
  visitorName?: string | null;
  photoUrl?: string | null;
  wishImageUrl?: string | null;
  wishImageStatus?: string;
  wishImageRevealedAt?: Date | null;
  wishImageAttempts?: number;
  starName?: string;
  starStage?: number;
  createdAt?: Date;
} = {}) {
  return {
    id: overrides.id ?? makeId(),
    guestIdentityId: overrides.guestIdentityId !== undefined ? overrides.guestIdentityId : makeId(),
    visitorName: overrides.visitorName ?? "테스트 방문자",
    photoUrl: overrides.photoUrl ?? "photos/test.jpg",
    wishImageUrl: overrides.wishImageUrl ?? "wishart/test.png",
    wishImageStatus: overrides.wishImageStatus ?? "ready",
    wishImageRevealedAt: overrides.wishImageRevealedAt ?? null,
    wishImageAttempts: overrides.wishImageAttempts ?? 0,
    starName: overrides.starName ?? "나의 별",
    starStage: overrides.starStage ?? 1,
    createdAt: overrides.createdAt ?? new Date("2024-01-01"),
  };
}

function makeIdentity(overrides: { id?: string; expiresAt?: Date } = {}) {
  return {
    id: overrides.id ?? makeId(),
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
  };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe("Phase 1 Access Control — checkin-status + dt/stars/[id]", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getSignedGetUrl).mockResolvedValue("https://r2.example.com/signed-url");
  });

  // ── 1. checkin-status ─────────────────────────────────────────────────────

  describe("GET /api/dt/checkin-status", () => {
    it("[비인증] 쿠키 없음 → 401", async () => {
      const req = makeGetRequest("http://localhost/api/dt/checkin-status?starId=star-1");
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.error).toBe("unauthorized");
    });

    it("[정상 소유자] 유효한 쿠키 + 소유 별 → 200 + 개인정보 포함", async () => {
      const identityId = makeId();
      const token = makeToken();
      const star = makeStarRow({
        guestIdentityId: identityId,
        wishImageRevealedAt: null,
        photoUrl: "photos/p.jpg",
      });
      const wish = { content: "소원 내용입니다" };
      const identity = makeIdentity({ id: identityId });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);
      vi.mocked(prisma.dtWish.findFirst).mockResolvedValueOnce(wish as never);

      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status?starId=star-1",
        { [GUEST_TOKEN_COOKIE_NAME]: token }
      );
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.visitorName).toBe("테스트 방문자");
      expect(body.wishContent).toBe("소원 내용입니다");
      expect(body.wishImageUrl).toBe("https://r2.example.com/signed-url");
    });

    it("[비소유자] 쿠키 있으나 타인 별 → 403", async () => {
      const identityA = makeId();
      const identityB = makeId();
      const star = makeStarRow({ guestIdentityId: identityA });
      const identity = makeIdentity({ id: identityB }); // 쿠키는 B 소유

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);

      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status?starId=star-1",
        { [GUEST_TOKEN_COOKIE_NAME]: makeToken() }
      );
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toBe("forbidden");
    });

    it("[만료 쿠키] identity.expiresAt 과거 → 401", async () => {
      const identityId = makeId();
      const star = makeStarRow({ guestIdentityId: identityId });
      const identity = makeIdentity({
        id: identityId,
        expiresAt: new Date(Date.now() - 1000),
      });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);

      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status?starId=star-1",
        { [GUEST_TOKEN_COOKIE_NAME]: makeToken() }
      );
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(401);
    });

    it("[위조 쿠키] DB에 없는 tokenHash → 401", async () => {
      const star = makeStarRow({ guestIdentityId: makeId() });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(null);

      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status?starId=star-1",
        { [GUEST_TOKEN_COOKIE_NAME]: "forged-random-token" }
      );
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(401);
    });

    it("[레거시 별] guestIdentityId=null + 임의 쿠키 → 200 + 개인정보 null", async () => {
      const star = makeStarRow({
        guestIdentityId: null,
        visitorName: "레거시 방문자",
        wishImageUrl: "wishart/legacy.png",
      });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);

      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status?starId=star-legacy",
        { [GUEST_TOKEN_COOKIE_NAME]: makeToken() }
      );
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      // 개인정보 차단 확인
      expect(body.visitorName).toBeNull();
      expect(body.wishContent).toBeNull();
      expect(body.wishImageUrl).toBeNull();
      // 레거시 별 표시
      expect(body._legacy).toBe(true);
      // DtGuestIdentity 조회하지 않음
      expect(vi.mocked(prisma.dtGuestIdentity.findUnique)).not.toHaveBeenCalled();
      // DtWish 조회하지 않음
      expect(vi.mocked(prisma.dtWish.findFirst)).not.toHaveBeenCalled();
    });

    it("[이용권 복구 회귀] 복구 후 새 쿠키로 소유자 접근 성공", async () => {
      // 복구 후 scenario: CheckinPageContent가 새 쿠키(isResuming)로 fetchCheckinStatus 호출
      const identityId = makeId();
      const newToken = makeToken(); // 복구 후 새 토큰
      const star = makeStarRow({
        guestIdentityId: identityId,
        photoUrl: "photos/p.jpg",
        wishImageUrl: "wishart/w.png",
        wishImageRevealedAt: new Date("2024-06-01"),
      });
      const wish = { content: "복구된 소원" };
      const identity = makeIdentity({ id: identityId });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);
      vi.mocked(prisma.dtWish.findFirst).mockResolvedValueOnce(wish as never);

      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status?starId=star-1",
        { [GUEST_TOKEN_COOKIE_NAME]: newToken }
      );
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.status).toBe("revealed");
      expect(body.wishContent).toBe("복구된 소원");
    });

    it("[hashGuestToken 검증] 쿠키 토큰이 올바르게 해싱되어 조회됨", async () => {
      const identityId = makeId();
      const token = makeToken();
      const tokenHash = hashGuestToken(token);
      const star = makeStarRow({ guestIdentityId: identityId });
      const identity = makeIdentity({ id: identityId });
      const wish = { content: "소원" };

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);
      vi.mocked(prisma.dtWish.findFirst).mockResolvedValueOnce(wish as never);

      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status?starId=star-1",
        { [GUEST_TOKEN_COOKIE_NAME]: token }
      );
      await checkinStatusGET(req);

      // dtGuestIdentity.findUnique가 tokenHash로 호출됐는지 확인
      expect(vi.mocked(prisma.dtGuestIdentity.findUnique)).toHaveBeenCalledWith({
        where: { tokenHash },
        select: { id: true, expiresAt: true },
      });
    });

    it("[starId 없음] 400 반환", async () => {
      const req = makeGetRequest(
        "http://localhost/api/dt/checkin-status",
        { [GUEST_TOKEN_COOKIE_NAME]: makeToken() }
      );
      const res = await checkinStatusGET(req);
      expect(res.status).toBe(400);
    });
  });

  // ── 2. dt/stars/[id] ─────────────────────────────────────────────────────

  describe("GET /api/dt/stars/:id", () => {
    async function callStarsGET(id: string, cookies?: Record<string, string>) {
      const req = makeGetRequest(
        `http://localhost/api/dt/stars/${id}`,
        cookies
      );
      return starsGET(req, { params: Promise.resolve({ id }) });
    }

    it("[공개 별자리 정보] 쿠키 없어도 starName/createdAt/dayCount/starStage 반환", async () => {
      const star = makeStarRow({ guestIdentityId: makeId() });
      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);

      const res = await callStarsGET("star-1");
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.starName).toBe("나의 별");
      expect(body.createdAt).toBeTruthy();
      expect(typeof body.dayCount).toBe("number");
      expect(body.starStage).toBe(1);
      // 소원 원문 미반환
      expect(body.currentWish).toBeNull();
    });

    it("[정상 소유자] 유효한 쿠키 → currentWish 포함", async () => {
      const identityId = makeId();
      const token = makeToken();
      const star = makeStarRow({ guestIdentityId: identityId });
      const wish = { id: makeId(), content: "내 소원입니다" };
      const identity = makeIdentity({ id: identityId });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);
      vi.mocked(prisma.dtWish.findFirst).mockResolvedValueOnce(wish as never);

      const res = await callStarsGET("star-1", { [GUEST_TOKEN_COOKIE_NAME]: token });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.currentWish).toEqual(wish);
    });

    it("[비인증] 쿠키 없음 → currentWish null, 공개 필드 정상 반환", async () => {
      const star = makeStarRow({ guestIdentityId: makeId() });
      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);

      const res = await callStarsGET("star-1");
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.currentWish).toBeNull();
      expect(body.starName).toBe("나의 별");
      // DtWish 조회하지 않음
      expect(vi.mocked(prisma.dtWish.findFirst)).not.toHaveBeenCalled();
    });

    it("[비소유자] 쿠키 있으나 타인 별 → currentWish null", async () => {
      const identityA = makeId();
      const identityB = makeId();
      const star = makeStarRow({ guestIdentityId: identityA });
      const identity = makeIdentity({ id: identityB });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);

      const res = await callStarsGET("star-1", { [GUEST_TOKEN_COOKIE_NAME]: makeToken() });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.currentWish).toBeNull();
      expect(vi.mocked(prisma.dtWish.findFirst)).not.toHaveBeenCalled();
    });

    it("[만료 쿠키] identity.expiresAt 과거 → currentWish null", async () => {
      const identityId = makeId();
      const star = makeStarRow({ guestIdentityId: identityId });
      const identity = makeIdentity({
        id: identityId,
        expiresAt: new Date(Date.now() - 1000),
      });

      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);
      vi.mocked(prisma.dtGuestIdentity.findUnique).mockResolvedValueOnce(identity as never);

      const res = await callStarsGET("star-1", { [GUEST_TOKEN_COOKIE_NAME]: makeToken() });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.currentWish).toBeNull();
    });

    it("[레거시 별] guestIdentityId=null + 임의 쿠키 → currentWish null, 공개 필드 정상", async () => {
      const star = makeStarRow({ guestIdentityId: null });
      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(star as never);

      const res = await callStarsGET("star-legacy", { [GUEST_TOKEN_COOKIE_NAME]: makeToken() });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.currentWish).toBeNull();
      expect(body.starName).toBe("나의 별");
      // DtGuestIdentity 조회하지 않음
      expect(vi.mocked(prisma.dtGuestIdentity.findUnique)).not.toHaveBeenCalled();
    });

    it("[존재하지 않는 별] 404 반환", async () => {
      vi.mocked(prisma.dtStar.findUnique).mockResolvedValueOnce(null);

      const res = await callStarsGET("nonexistent");
      expect(res.status).toBe(404);
    });
  });
});
