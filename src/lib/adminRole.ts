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

// ── GitHub OAuth 관리자 신원 (PHX-WISHART-014, 2026-11-30) ──────────────
// 관리자 신원은 GitHub 가 검증한 숫자 사용자 ID(profile.id)로만 판정한다.
// 닉네임, 공개 이름(login/name), 이메일은 권한 근거가 아니다.
// 허용 목록은 서버 전용 환경변수 ADMIN_GITHUB_IDS (쉼표 구분 숫자 ID). 실제 값은 코드에 두지 않는다.
export const GITHUB_PROVIDER_ID = "github" as const;
export const CREDENTIALS_PROVIDER_ID = "credentials" as const;

/** 허용 목록 파싱. 숫자가 아닌 항목은 버리고 중복을 제거한다. */
export function parseAdminGithubIds(raw: string | undefined): string[] {
  if (!raw) return [];
  const ids = raw.split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
  return Array.from(new Set(ids));
}

/** 숫자 GitHub ID 가 현재 허용 목록에 있는지. 목록이 비어 있으면 누구도 관리자가 아니다. */
export function isAdminGithubId(githubId: unknown, raw: string | undefined): boolean {
  if (typeof githubId !== "string" && typeof githubId !== "number") return false;
  const id = String(githubId);
  if (!/^\d+$/.test(id)) return false;
  return parseAdminGithubIds(raw).includes(id);
}

/**
 * 토큰의 역할을 매 요청마다 다시 계산한다.
 * - 관리자는 provider 가 github 이고 검증된 githubId 가 현재 허용 목록에 있을 때만.
 * - 들어온 token.role 값은 신뢰하지 않는다 (기존 admin JWT 재사용 방지).
 * - 허용 목록에서 제거된 ID 는 기존 세션에서도 즉시 일반 사용자가 된다.
 */
export function computeTokenRole(
  token: { provider?: unknown; githubId?: unknown } | null | undefined,
  adminGithubIdsRaw: string | undefined,
): AppRole {
  if (token?.provider !== GITHUB_PROVIDER_ID) return USER_ROLE;
  return isAdminGithubId(token.githubId, adminGithubIdsRaw) ? ADMIN_ROLE : USER_ROLE;
}
