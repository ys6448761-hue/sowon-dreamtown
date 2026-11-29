import { describe, it, expect } from "vitest";
import {
  parseAdminGithubIds,
  isAdminGithubId,
  computeTokenRole,
  ADMIN_ROLE,
  USER_ROLE,
} from "@/lib/adminRole";

// 실제 GitHub 숫자 ID 는 테스트에도 넣지 않는다. 가짜 숫자만 쓴다.
const ALLOWED = "111111";
const OTHER = "222222";
const LIST = `${ALLOWED},${OTHER}`;

describe("ADMIN_GITHUB_IDS 파싱", () => {
  it("숫자 ID 만 남기고 공백·중복·빈 항목을 정리한다", () => {
    expect(parseAdminGithubIds(` ${ALLOWED} , abc ,,${ALLOWED},${OTHER}`)).toEqual([ALLOWED, OTHER]);
  });
  it("미설정 또는 빈 값이면 누구도 허용하지 않는다", () => {
    expect(parseAdminGithubIds(undefined)).toEqual([]);
    expect(parseAdminGithubIds("")).toEqual([]);
    expect(isAdminGithubId(ALLOWED, undefined)).toBe(false);
  });
});

describe("GitHub 숫자 ID 판정", () => {
  it("목록에 있는 숫자 ID 는 허용", () => {
    expect(isAdminGithubId(ALLOWED, LIST)).toBe(true);
    expect(isAdminGithubId(Number(ALLOWED), LIST)).toBe(true);
  });
  it("목록에 없는 숫자 ID 는 거부", () => {
    expect(isAdminGithubId("999999", LIST)).toBe(false);
  });
  it("닉네임·이름처럼 숫자가 아닌 값은 거부 (허용 목록에 같은 문자열이 있어도)", () => {
    expect(isAdminGithubId("푸르미르", "푸르미르")).toBe(false);
    expect(isAdminGithubId("octocat", "octocat")).toBe(false);
  });
});

describe("토큰 역할 계산 (computeTokenRole)", () => {
  it("일반 닉네임 세션은 허용 목록 ID 가 있어도 관리자가 아니다", () => {
    expect(computeTokenRole({ provider: "credentials", githubId: ALLOWED }, LIST)).toBe(USER_ROLE);
  });
  it("provider 가 없는 기존 세션은 관리자가 아니다", () => {
    expect(computeTokenRole({}, LIST)).toBe(USER_ROLE);
    expect(computeTokenRole(undefined, LIST)).toBe(USER_ROLE);
  });
  it("등록되지 않은 GitHub ID 는 거부", () => {
    expect(computeTokenRole({ provider: "github", githubId: "999999" }, LIST)).toBe(USER_ROLE);
  });
  it("검증된 GitHub 신원이 허용 목록에 있으면 관리자", () => {
    expect(computeTokenRole({ provider: "github", githubId: ALLOWED }, LIST)).toBe(ADMIN_ROLE);
  });
  it("기존 admin 역할 토큰을 재사용하지 못한다 (role 입력값은 무시)", () => {
    // 토큰에 role=admin 이 남아 있어도 provider/githubId 로 다시 계산한다.
    expect(computeTokenRole({ provider: "credentials", githubId: ALLOWED, role: "admin" } as never, LIST)).toBe(USER_ROLE);
    expect(computeTokenRole({ role: "admin" } as never, LIST)).toBe(USER_ROLE);
  });
  it("허용 목록에서 제거된 ID 는 기존 세션에서도 즉시 차단된다", () => {
    const token = { provider: "github", githubId: ALLOWED };
    expect(computeTokenRole(token, LIST)).toBe(ADMIN_ROLE);
    expect(computeTokenRole(token, OTHER)).toBe(USER_ROLE);
    expect(computeTokenRole(token, "")).toBe(USER_ROLE);
  });
});
