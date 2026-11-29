# PHX-WISHART-014 — 관리자 인증 권한 판정 수정 Evidence V1

- 날짜: 2026-11-30
- 기준: `origin/main` 57d30b0 (운영 Live 와 동일). 격리 브랜치 `fix/phx-wishart-014-admin-role`, 로컬 커밋만 함 (Push 없음).
- 상태: **로컬 코드 작업 완료. 운영 반영 아님.** 배포, 운영 환경변수 변경, 관리자 로그인 활성화는 승인되지 않음.

## 1. 문제 (코드 확인)
- 닉네임 Credentials 로그인은 비밀번호 검증이 없고, 없는 닉네임이면 사용자를 새로 만든다.
- 관리자 판정이 세션 사용자 이름을 `NEXT_PUBLIC_ADMIN_ALLOWLIST` 와 비교했다. 허용 목록 이름을 닉네임으로 쓰면 관리자 권한을 얻을 수 있는 구조였다.
- 허용 목록이 클라이언트 번들에 들어갔다 (`NEXT_PUBLIC_*`).

## 2. 적용한 권한 모델
- **권한 근거**: 서버가 검증한 세션 역할 `role` 뿐이다. 이름, 닉네임, 허용 목록은 쓰지 않는다.
- **닉네임 로그인**: 항상 `role: 'user'`를 부여한다.
- **역할 전달**: `jwt` 콜백에서 `token.role`, `session` 콜백에서 `session.user.role`로 전달한다. 토큰에 role 이 없으면 일반 사용자 (fail-closed).
- **관리자 역할 부여 경로**: 없다. 어떤 제공자도 `admin` 을 부여하지 않는다. 신뢰 가능한 신원 절차가 확정되지 않았으므로 관리자 로그인은 **활성화하지 않았다**. 단일 공유 비밀값 로그인은 도입하지 않았다.

## 3. 수정 범위 (실제 변경 파일 13개)
| 구분 | 파일 | 변경 |
|---|---|---|
| 신규 | `src/lib/adminRole.ts` | `isAdminSession`, `adminGuard`(미인증 401, 일반 사용자 403), `roleFromToken`, `normalizeRole` |
| 수정 | `src/lib/admin.ts` | 이름 기반 `isAdmin`·허용 목록 제거, 신규 모듈 재수출 |
| 수정 | `src/lib/auth.ts` | 닉네임 제공자 `role: 'user'`, jwt·session 콜백에 role 전달 |
| 수정 | `src/types/next-auth.d.ts` | `User`, `Session.user`, `JWT`에 `role` 타입 추가 |
| 수정 | `src/app/api/admin/dt/vouchers/route.ts` | 판정을 `isAdminSession(session)`으로 교체 |
| 수정 | `src/app/api/admin/events/route.ts` | 동일 |
| 수정 | `src/app/api/admin/kpi/route.ts` | 동일 |
| 수정 | `src/app/api/admin/metrics/route.ts` | 동일 |
| 수정 | `src/app/api/admin/posts/route.ts` | 동일 |
| 수정 | `src/app/api/admin/posts/[id]/logs/route.ts` | 동일 |
| 수정 | `src/app/admin/page.tsx`, `posts/page.tsx`, `metrics/page.tsx`, `vouchers/page.tsx` | 화면 판정을 `isAdminSession(session)`으로 교체 |
| 신규 | `src/__tests__/admin-role/adminRole.test.ts` | 역할 판정 및 라우트 검사 8건 |

- 기존 관리자 API 9개 중 `schedules` 3개는 `origin/main`에 없고 작업 트리의 미커밋 변경에만 있으므로 **이번 수정에서 제외했다** (미커밋 68개 보호).
- `src/middleware.ts`는 변경하지 않았다. 서버 API 검사가 1차 통제이며, 미들웨어 보조 방어는 별도 결정 사항으로 남긴다.

## 4. 검증 결과
- `src/__tests__/admin-role` 8/8 통과.
  - 역할 정규화: role 없음·알 수 없는 값은 일반 사용자.
  - 토큰 role 전달.
  - 허용 목록 이름이어도 `user` 역할이면 관리자 아님.
  - 공통 가드: 미인증 401, 일반 사용자 403, 관리자 통과.
  - 라우트 `dt/vouchers` GET: 미인증 401, 허용 목록 이름의 일반 사용자 403, 서버 검증 관리자 200 (Prisma 는 모의).
- 타입 검사 `tsc --noEmit`: 기준선과 오류 집합 동일 (20건, 모두 기존 문제. 생성된 Prisma 클라이언트 부재와 `generate-image.ts`). **신규 타입 오류 없음.**
- 사용자 흐름 회귀 `dt-ownership`, `dt-me-star`: 실패 12건은 기준선과 이름까지 동일 (기존 실패). `dt-me-star` 통과.
- 코드 검색: 관리자 역할을 부여하는 코드 경로 없음. `NEXT_PUBLIC_ADMIN_ALLOWLIST`는 주석에만 남음.

## 5. 일반 사용자 영향
- 닉네임 로그인, 체크인, 좋아요, 게시, `dt/claim`, `dt/me/star` 등 일반 흐름은 **바뀌지 않는다** (세션의 role 필드만 추가됨).
- 관리자 기능은 **현재 전부 잠긴다** (관리자 역할을 받을 경로가 없음). 기존 관리자 로그인 방식이 이름 기반이었으므로, 기존 관리자 세션도 권한을 잃는다.

## 6. 배포 전 필요한 조건 (별도 승인 사항)
- 관리자 신원 절차 확정 (검증 가능한 신원 또는 별도 서버 측 인증). 이 절차가 승인되기 전에는 관리자 로그인이 불가능하다.
- `render.yaml`의 `NEXT_PUBLIC_ADMIN_ALLOWLIST` 선언 제거 여부 결정 (현재 코드는 읽지 않는다).
- 미들웨어 보조 방어 추가 여부 결정.
- 이 브랜치의 Push, PR, 병합, 배포 승인.

## 7. 확정된 위험과 미확인 사항
- 확정 (코드): 비밀번호 없는 닉네임 인증, 이름 기반 판정, 허용 목록의 클라이언트 노출. 이번 수정으로 판정 근거에서 제거됨.
- 미확인: 과거에 허용 목록 이름으로 관리자 API 가 실제 호출되었는지 (확인하지 않음, 악용 실험 금지). 운영 관리자 계정 존재 여부. Render 의 관리자 관련 환경변수 상태.
- 기존 한계 (수정하지 않음): `dt-ownership` 실패 12건, `generate-image.ts` Buffer 오류 1건.
