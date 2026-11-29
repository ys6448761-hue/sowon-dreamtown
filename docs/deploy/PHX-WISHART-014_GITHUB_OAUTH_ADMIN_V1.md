# PHX-WISHART-014 — GitHub OAuth 관리자 신원 검증 구현 Evidence V1

- 날짜: 2026-11-30
- 브랜치: `fix/phx-wishart-014-admin-role` (격리 worktree `C:\DEV\_worktrees\phx-wishart-014-admin`), 기준 `80ab1b3`
- 상태: **로컬 구현 완료. 운영 배포 아님.** Push, PR, 병합, Render 배포, 운영 환경변수 설정, 운영 로그인은 승인되지 않음.

## 1. 구현 내용
- **관리자 신원**: GitHub 가 검증한 숫자 사용자 ID (`profile.id`) 만 사용. 닉네임, 공개 이름(login), 이메일은 판정에 쓰지 않음.
- **제공자 등록**: `next-auth/providers/github` 를 `AUTH_GITHUB_ID`·`AUTH_GITHUB_SECRET` 이 **모두** 있을 때만 등록. 하나라도 없으면 미등록 (fail-closed).
- **허용 목록**: 서버 전용 `ADMIN_GITHUB_IDS` (쉼표 구분 숫자 ID). 숫자가 아닌 항목은 버림. 빈 값이면 누구도 관리자가 아님. 운영 기본 구성은 Founder 계정 숫자 ID 1개.
- **역할 계산**: `computeTokenRole` 로 **매 요청마다 재계산**. 입력된 `token.role` 은 무시. `provider === 'github'` 이고 `githubId` 가 현재 허용 목록에 있을 때만 `admin`.
- **토큰 기록**: GitHub 로그인 시점에만 `provider='github'`, `githubId=profile.id` 기록. 닉네임 등 다른 제공자 로그인은 두 필드를 지움.
- **허용 목록 제거**: 목록에서 빠진 ID 는 기존 세션이어도 다음 요청부터 일반 사용자.
- **화면 진입점**: 관리자 화면 4곳의 "접근 권한이 없습니다" 분기에 `GitHub로 관리자 로그인` 버튼 (`AdminGithubSignIn`). 권한을 주지 않으며, 역할은 서버가 판정.
- **API 보호 유지**: 관리자 API 6개 (`dt/vouchers`, `events`, `kpi`, `metrics`, `posts`, `posts/[id]/logs`) 와 화면 4개의 서버 역할 검사는 그대로. 미인증 401, 일반 사용자 403.

## 2. 환경변수 (이름만, 값은 코드·문서·로그에 없음)
| 이름 | 용도 | 비고 |
|---|---|---|
| `AUTH_GITHUB_ID` | GitHub OAuth App Client ID | 서버 전용, Founder 가 Render 에 설정 |
| `AUTH_GITHUB_SECRET` | GitHub OAuth App Client Secret | 서버 전용, Founder 가 Render 에 설정 |
| `ADMIN_GITHUB_IDS` | 관리자 GitHub 숫자 ID 목록 | 서버 전용, Founder 본인 숫자 ID 1개 |
| `AUTH_SECRET` | NextAuth JWT 서명 | 기존 설정. 존재 여부 UNKNOWN |

- OAuth 콜백 URL (GitHub App 설정, Founder 직접): `https://sowon-dream-plaza.onrender.com/api/auth/callback/github`.
- `NEXT_PUBLIC_ADMIN_ALLOWLIST` 는 코드에서 더 이상 읽지 않음. `render.yaml` 선언 제거는 별도 결정.

## 3. 일반 사용자 영향
- 닉네임 Credentials 로그인, 체크인, 좋아요, 게시, `dt/*` 흐름 **변경 없음**. 세션에 `role=user` 만 추가됨.
- GitHub 제공자는 관리자 화면 버튼에서만 사용됨. 일반 흐름에는 GitHub 로그인 진입점이 없음.

## 4. 검증
- 관리자 역할 테스트 `src/__tests__/admin-role` **19/19 통과**.
  - 파싱: 숫자만 남김, 공백·중복 정리, 빈 값은 누구도 허용하지 않음.
  - 판정: 허용 목록 숫자 ID 허용, 미등록 숫자 ID 거부, 닉네임·문자열 ID 거부.
  - 토큰: 닉네임 세션 거부, provider 없는 기존 세션 거부, 미등록 GitHub ID 거부, 승인된 GitHub ID 허용, 기존 `role=admin` 토큰 재사용 거부, 목록에서 제거된 ID 즉시 차단.
  - API: 미인증 401, 일반 사용자 403, 관리자 통과 200 (Prisma 모의).
- `tsc --noEmit`: 기준선과 오류 집합 동일. 신규 오류 없음 (기존 `generate-image.ts` 1건만 남음, 생성된 클라이언트 생성 후).
- `next build --webpack` (placeholder URL, 로컬 worktree 한정): **성공**.
- 사용자 흐름 회귀 `dt-ownership`, `dt-me-star`: 실패 12건은 기준선과 이름까지 동일 (기존 실패).
- 실제 GitHub OAuth 왕복, 실제 운영 로그인, 실제 숫자 ID 는 **검증하지 않음**. 실제 값은 코드에 넣지 않음.

## 5. 미확인 사항과 위험
- JWT `jwt` 콜백이 세션 조회마다 호출되어 역할이 재계산된다는 점은 next-auth v5 beta 동작에 의존. 운영 전 실제 로그인으로 확인 필요 (미검증).
- `AUTH_SECRET` 존재 여부 UNKNOWN.
- `middleware.ts` 보조 방어는 추가하지 않음 (서버 API 검사가 1차 통제).
- 관리자 로그인은 OAuth 앱과 환경변수 설정 전까지 실제로는 동작하지 않음 (fail-closed).

## 6. 배포 전 Founder 설정 (이름만)
1. GitHub OAuth App 생성 (콜백 URL 위 참조).
2. Render `sowon-dream-plaza`: `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `ADMIN_GITHUB_IDS` 설정.
3. `AUTH_SECRET` 존재 확인 (값 조회 없음).
4. 배포는 별도 승인.
