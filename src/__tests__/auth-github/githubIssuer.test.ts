import { describe, it, expect } from "vitest";
import GitHub from "next-auth/providers/github";
import { GITHUB_OAUTH_ISSUER, githubProviderConfig } from "@/lib/githubOAuth";

// 테스트 값은 명백한 가짜다. 실제 Client ID·Secret 은 코드·테스트에 넣지 않는다.
const FAKE_ENV = { AUTH_GITHUB_ID: "test-client-id", AUTH_GITHUB_SECRET: "test-client-secret" };

describe("GitHub OAuth issuer 설정", () => {
  it("GitHub 발급자 값은 https://github.com/login/oauth", () => {
    expect(GITHUB_OAUTH_ISSUER).toBe("https://github.com/login/oauth");
  });

  it("issuer 가 명시된 제공자 설정을 만든다 (Client ID·Secret 이 모두 있을 때)", () => {
    expect(githubProviderConfig(FAKE_ENV)).toEqual({
      clientId: "test-client-id",
      clientSecret: "test-client-secret",
      issuer: "https://github.com/login/oauth",
    });
  });

  it("Client ID 또는 Secret 이 없으면 설정을 만들지 않는다 (fail-closed)", () => {
    expect(githubProviderConfig({})).toBeNull();
    expect(githubProviderConfig({ AUTH_GITHUB_ID: "x" })).toBeNull();
    expect(githubProviderConfig({ AUTH_GITHUB_SECRET: "x" })).toBeNull();
  });

  it("설치된 Auth.js GitHub 제공자에 issuer 옵션이 실제로 전달된다", () => {
    const cfg = githubProviderConfig(FAKE_ENV)!;
    const provider = GitHub(cfg) as unknown as { options?: { issuer?: string } };
    expect(provider.options?.issuer).toBe("https://github.com/login/oauth");
  });

  it("issuer 를 빼면 기본값(authjs.dev)으로 떨어지는 원인을 재현한다 (수정 전 상태 기록)", () => {
    const provider = GitHub({ clientId: "test-client-id", clientSecret: "test-client-secret" }) as unknown as { options?: { issuer?: string } };
    expect(provider.options?.issuer).toBeUndefined();
  });
});
