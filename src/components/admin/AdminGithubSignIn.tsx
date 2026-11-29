"use client";

import { signIn } from "next-auth/react";

/**
 * 관리자 화면의 최소 로그인 진입점. GitHub OAuth 로만 로그인한다.
 * 권한 여부는 서버가 GitHub 숫자 ID 로 판정하므로, 이 버튼은 권한을 주지 않는다.
 */
export default function AdminGithubSignIn() {
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => signIn("github", { callbackUrl: window.location.href })}
        className="px-4 py-2 rounded-lg bg-gray-900 text-white text-sm hover:bg-gray-700"
      >
        GitHub로 관리자 로그인
      </button>
    </div>
  );
}
