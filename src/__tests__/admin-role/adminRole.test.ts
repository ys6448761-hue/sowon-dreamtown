import { describe, it, expect, vi, beforeEach } from "vitest";

// 관리자 API 라우트 검사는 인증 함수와 DB 를 모의해 상태 코드만 확인한다 (실제 DB·실제 로그인 없음).
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { dtWishartOrder: { findMany: vi.fn().mockResolvedValue([]) } } }));

import { normalizeRole, roleFromToken, isAdminSession, adminGuard, ADMIN_ROLE, USER_ROLE } from "@/lib/adminRole";
import { auth } from "@/lib/auth";
import { NextRequest } from "next/server";
import { GET as vouchersGET } from "@/app/api/admin/dt/vouchers/route";

const nicknameUser = { user: { id: "u1", name: "푸르미르", role: "user" as const } };
const verifiedAdmin = { user: { id: "a1", name: "관리자", role: "admin" as const } };

describe("역할 판정 (서버 검증 역할만 사용)", () => {
  it("role 이 없거나 알 수 없는 값이면 일반 사용자 (fail-closed)", () => {
    expect(normalizeRole(undefined)).toBe(USER_ROLE);
    expect(normalizeRole(null)).toBe(USER_ROLE);
    expect(normalizeRole("ADMIN")).toBe(USER_ROLE);
    expect(normalizeRole("admin ")).toBe(USER_ROLE);
    expect(normalizeRole(ADMIN_ROLE)).toBe(ADMIN_ROLE);
  });
  it("토큰에 role 이 없으면 세션 역할은 일반 사용자", () => {
    expect(roleFromToken({})).toBe(USER_ROLE);
    expect(roleFromToken(undefined)).toBe(USER_ROLE);
    expect(roleFromToken({ role: "admin" })).toBe(ADMIN_ROLE);
  });
  it("허용 목록에 있던 이름이라도 role 이 user 면 관리자가 아니다", () => {
    expect(isAdminSession(nicknameUser)).toBe(false);
    expect(isAdminSession(null)).toBe(false);
    expect(isAdminSession({ user: {} })).toBe(false);
  });
  it("관리자 역할이면 관리자다", () => {
    expect(isAdminSession(verifiedAdmin)).toBe(true);
  });
  it("공통 가드: 미인증 401, 일반 사용자 403, 관리자 통과(null)", () => {
    expect(adminGuard(null)).toEqual({ status: 401 });
    expect(adminGuard(nicknameUser)).toEqual({ status: 403 });
    expect(adminGuard(verifiedAdmin)).toBeNull();
  });
});

describe("관리자 API 라우트 (dt/vouchers GET) 서버 검사", () => {
  beforeEach(() => {
    vi.mocked(auth).mockReset();
  });
  it("미인증 요청은 401", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await vouchersGET(new NextRequest("http://localhost/api/admin/dt/vouchers") as never);
    expect(res.status).toBe(401);
  });
  it("허용 목록 이름이어도 일반 사용자 역할이면 403", async () => {
    vi.mocked(auth).mockResolvedValueOnce(nicknameUser as never);
    const res = await vouchersGET(new NextRequest("http://localhost/api/admin/dt/vouchers") as never);
    expect(res.status).toBe(403);
  });
  it("서버 검증 관리자 역할이면 권한 검사를 통과한다 (401/403 아님)", async () => {
    vi.mocked(auth).mockResolvedValueOnce(verifiedAdmin as never);
    const res = await vouchersGET(new NextRequest("http://localhost/api/admin/dt/vouchers") as never);
    expect(res.status).toBe(200);
  });
});
