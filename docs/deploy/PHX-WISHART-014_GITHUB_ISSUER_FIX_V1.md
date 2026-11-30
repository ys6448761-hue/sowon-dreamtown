# PHX-WISHART-014 — GitHub OAuth issuer 불일치 최소 수정 Evidence V1

- 날짜: 2026-11-30
- 기준: `origin/main` 4596b8c (운영 Live 와 동일). 격리 브랜치 `fix/phx-wishart-014-github-issuer`, 로컬 커밋만 함 (Push 없음).
- 상태: **로컬 수정 완료. 운영 반영 아님.** 배포·Push·PR·병합·운영 로그인 재시도 승인되지 않음.

## 1. 운영 증상 (Founder 확정 기록)
- Render 콜백 로그: `CallbackRouteError`, `unexpected "iss" (issuer) response parameter value`, `expected: https://authjs.dev`.
- GitHub 실제 발급자: `https://github.com/login/oauth`.
- 사용 버전: `next-auth 5.0.0-beta.30` (설치본 확인 일치). 외부 기록: nextauthjs/next-auth #13408, 수정 PR #13410.

## 2. 원인 (설치된 코드 확인)
- GitHub 제공자 (`@auth/core/providers/github.js`) 는 `issuer` 를 설정하지 않는다. 사용자 설정은 `options: config` 로만 들어간다.
- 정규화 단계 (`lib/utils/providers.js`) 는 사용자 옵션을 기본값 위에 병합한다. `issuer` 가 없으면 `undefined`.
- 콜백 (`lib/actions/callback/oauth/callback.js`) 은 토큰·사용자정보 URL 이 `authjs.dev` 가 아니면 `as.issuer = provider.issuer ?? "https://authjs.dev"` 를 쓴다. 이 값으로 RFC 9207 `iss` 응답 파라미터를 검사한다.
- 따라서 GitHub 가 보낸 `iss=https://github.com/login/oauth` 가 기본값 `https://authjs.dev` 와 달라 실패한다.
- 이 경로는 GitHub 에서 디스커버리 요청을 하지 않는다 (`authjs.dev` 호스트 분기 아님). 따라서 `issuer` 를 명시해도 OIDC 디스커버리가 새로 일어나지 않는다.

## 3. 수정 방식
- `src/lib/githubOAuth.ts` (신규): `GITHUB_OAUTH_ISSUER = "https://github.com/login/oauth"` 상수와 `githubProviderConfig(env)`.
  - Client ID 와 Secret 이 **모두** 있을 때만 `{clientId, clientSecret, issuer}` 를 돌려준다. 하나라도 없으면 `null` (fail-closed).
- `src/lib/auth.ts`: `GitHub(config)` 로 호출하도록 바꿨다. 나머지 (RFC 9207 `iss` 검사, state, PKCE, 콜백 처리) 는 **그대로 유지**한다. 검사를 끄거나 응답을 조작하지 않는다.
- Credentials 닉네임 로그인, `computeTokenRole`, `ADMIN_GITHUB_IDS` 검사, API·화면 역할 검사는 **변경하지 않았다**.

## 4. 변경 파일
| 파일 | 변경 |
|---|---|
| `src/lib/githubOAuth.ts` | 신규. issuer 상수와 fail-closed 설정 함수 |
| `src/lib/auth.ts` | GitHub 제공자 호출을 `githubProviderConfig` 로 교체 (4줄) |
| `src/__tests__/auth-github/githubIssuer.test.ts` | 신규. 5건 |
| `docs/deploy/PHX-WISHART-014_GITHUB_ISSUER_FIX_V1.md` | 신규. 본 문서 |

## 5. 검증
- `vitest`: `auth-github` 5건과 `admin-role` 19건, 합계 **24/24 통과**.
  - 발급자 값 고정, 설정 조건부 생성, 설정 누락 시 fail-closed.
  - 설치된 GitHub 제공자가 `options.issuer` 를 받는지 확인.
  - issuer 를 뺀 경우 `undefined` (수정 전 원인 재현).
- `tsc --noEmit`: 오류 1건 (`generate-image.ts` Buffer, 기존 기준선). 신규 오류 없음.
- `next build --webpack` (placeholder URL, 이 worktree 한정): 성공. 단, 빌드는 파라미터 타입을 넓히기 전에 실행했고, 이후 타입 검사로 확인함.

## 6. 미검증 사항
- 실제 GitHub OAuth 왕복 로그인 (재시도하지 않음). 수정 후 콜백이 정상 통과하는지는 운영 배포 후 확인 대상.
- 운영 환경변수 값 (확인하지 않음). 설정 여부는 Founder 기록을 따름.
- `iss` 검사 통과 후 사용자 정보 조회·역할 판정 전체 흐름의 실서비스 검증.

## 7. 배포 전 조건 (별도 승인)
- 이 커밋 배포는 Founder 승인 후 Render Manual Deploy 로만 한다 (Auto-Deploy Off).
- 배포 대상 SHA 는 승인 시 다시 확인한다.
