import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import {
  USER_ROLE,
  roleFromToken,
  computeTokenRole,
  GITHUB_PROVIDER_ID,
  CREDENTIALS_PROVIDER_ID,
} from "./adminRole";
import { prisma } from "./prisma";

// GitHub OAuth 는 Client ID 와 Secret 이 모두 있을 때만 등록한다 (미설정이면 fail-closed).
function githubProviders() {
  const clientId = process.env.AUTH_GITHUB_ID;
  const clientSecret = process.env.AUTH_GITHUB_SECRET;
  if (!clientId || !clientSecret) return [];
  return [GitHub({ clientId, clientSecret })];
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Credentials({
      name: "Nickname",
      credentials: {
        nickname: { label: "닉네임", type: "text" },
      },
      async authorize(credentials) {
        const nickname = credentials?.nickname as string;
        if (!nickname) return null;

        let user = await prisma.user.findFirst({ where: { nickname } });
        if (!user) {
          user = await prisma.user.create({ data: { nickname } });
        }

        await prisma.user.update({
          where: { id: user.id },
          data: { lastActiveAt: new Date() },
        });

        // 닉네임 로그인은 신원 검증이 없으므로 항상 일반 사용자 역할만 부여한다.
        return { id: user.id, name: user.nickname, role: USER_ROLE };
      },
    }),
    ...githubProviders(),
  ],
  session: { strategy: "jwt" },
  callbacks: {
    jwt({ token, user, account, profile }) {
      if (user) token.userId = user.id;
      if (account) {
        if (account.provider === GITHUB_PROVIDER_ID) {
          // GitHub 가 검증한 숫자 ID 만 기록한다 (로그인 시점에만 설정).
          token.provider = GITHUB_PROVIDER_ID;
          const id = (profile as { id?: unknown } | undefined)?.id;
          token.githubId = id != null ? String(id) : undefined;
        } else {
          // 닉네임 등 다른 제공자는 GitHub 신원 필드를 지운다.
          token.provider = account.provider ?? CREDENTIALS_PROVIDER_ID;
          token.githubId = undefined;
        }
      }
      // 역할은 매 요청마다 재계산한다. 들어온 token.role 은 무시한다.
      token.role = computeTokenRole(token, process.env.ADMIN_GITHUB_IDS);
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.userId as string;
        session.user.role = roleFromToken(token);
      }
      return session;
    },
  },
});
