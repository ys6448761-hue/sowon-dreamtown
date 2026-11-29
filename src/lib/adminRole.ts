/**
 * 관리자 권한 판정 (PHX-WISHART-014 보안 수정, 2026-11-30).
 * - 권한 근거는 서버가 검증한 세션 역할(role)뿐이다. 닉네임·이름·허용 목록(NEXT_PUBLIC_ADMIN_ALLOWLIST)은 쓰지 않는다.
 * - role 이 없거나 알 수 없는 값이면 일반 사용자로 취급한다 (fail-closed).
 * - 관리자 역할을 부여하는 신뢰 가능한 신원 절차는 아직 없다. 어떤 로그인 제공자도 admin 을 부여하지 않는다.
 */
export const ADMIN_ROLE = "admin" as const;
export const USER_ROLE = "user" as const;
export type AppRole = typeof ADMIN_ROLE | typeof USER_ROLE;

export function normalizeRole(role: unknown): AppRole {
  return role === ADMIN_ROLE ? ADMIN_ROLE : USER_ROLE;
}

/** JWT 토큰에서 세션 역할을 꺼낸다. 토큰에 role 이 없으면 일반 사용자. */
export function roleFromToken(token: { role?: unknown } | null | undefined): AppRole {
  return normalizeRole(token?.role);
}

type SessionLike = { user?: { role?: unknown } | null } | null | undefined;

/** 서버 검증 관리자 여부. */
export function isAdminSession(session: SessionLike): boolean {
  return !!session?.user && normalizeRole(session.user.role) === ADMIN_ROLE;
}

/** 관리자 API 공통 검사. 미인증 401, 관리자가 아니면 403, 통과하면 null. */
export function adminGuard(session: SessionLike): { status: 401 | 403 } | null {
  if (!session?.user) return { status: 401 };
  if (!isAdminSession(session)) return { status: 403 };
  return null;
}
