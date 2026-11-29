// 이름 기반 관리자 판정(isAdmin, NEXT_PUBLIC_ADMIN_ALLOWLIST)은 제거되었다.
// 관리자 판정은 서버 검증 역할만 사용한다. 자세한 내용은 adminRole.ts.
export { ADMIN_ROLE, USER_ROLE, isAdminSession, adminGuard, roleFromToken, normalizeRole } from "./adminRole";
