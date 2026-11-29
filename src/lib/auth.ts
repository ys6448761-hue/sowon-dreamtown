import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { USER_ROLE, normalizeRole, roleFromToken } from "./adminRole";
import { prisma } from "./prisma";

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
  ],
  session: { strategy: "jwt" },
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.userId = user.id;
        token.role = normalizeRole(user.role);
      }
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
