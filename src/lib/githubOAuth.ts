/**
 * GitHub OAuth 제공자 설정 (PHX-WISHART-014, 2026-11-30).
 * Auth.js(next-auth 5 beta.30)의 GitHub 제공자는 issuer 를 기본값으로 두지 않는다.
 * 그러면 콜백의 RFC 9207 `iss` 검사가 기본값 https://authjs.dev 와 비교하여 실패한다.
 * 실제 GitHub 발급자 값을 명시해 검사를 정상화한다. 검사 자체는 끄지 않는다.
 */
export const GITHUB_OAUTH_ISSUER = "https://github.com/login/oauth" as const;

/** Client ID·Secret 이 모두 있을 때만 설정을 돌려준다. 하나라도 없으면 null (fail-closed). */
export function githubProviderConfig(env: Record<string, string | undefined>): {
  clientId: string;
  clientSecret: string;
  issuer: typeof GITHUB_OAUTH_ISSUER;
} | null {
  const clientId = env.AUTH_GITHUB_ID;
  const clientSecret = env.AUTH_GITHUB_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, issuer: GITHUB_OAUTH_ISSUER };
}
