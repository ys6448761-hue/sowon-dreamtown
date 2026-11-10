/**
 * PHX-WISHART-014 — 이용권 코드 생성·해싱·Rate Limit
 *
 * - 코드 원문은 발급 시점에만 반환 (DB에 절대 저장하지 않음)
 * - DB에는 SHA-256 해시만 저장
 * - In-memory rate limit: Render 단일 인스턴스 가정 (재시작 시 초기화)
 */

import { createHash, randomBytes } from "crypto";

// O/0/I/1/L 제외 → 32자 알파벳·숫자 (추측 방지 + 오입력 최소화)
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;

export const VOUCHER_EXPIRY_DAYS = 30; // F1: 발급 후 30일

export function generateVoucherCode(): string {
  const bytes = randomBytes(CODE_LENGTH * 2); // 충분한 엔트로피
  let result = "";
  for (let i = 0; i < bytes.length && result.length < CODE_LENGTH; i++) {
    const idx = bytes[i] % ALPHABET.length;
    result += ALPHABET[idx];
  }
  return result;
}

export function hashVoucherCode(code: string): string {
  return createHash("sha256").update(code.toUpperCase().trim()).digest("hex");
}

// ── In-memory rate limit ───────────────────────────────────────────────────
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const voucherAttempts = new Map<string, { count: number; resetAt: number }>();

export type VoucherRateResult = "ok" | "rate_limited";

export function checkVoucherRateLimit(ip: string): VoucherRateResult {
  const now = Date.now();
  const entry = voucherAttempts.get(ip);
  if (entry) {
    if (now >= entry.resetAt) {
      voucherAttempts.delete(ip);
    } else if (entry.count >= MAX_ATTEMPTS) {
      return "rate_limited";
    }
  }
  return "ok";
}

export function recordVoucherFailure(ip: string): void {
  const now = Date.now();
  const current = voucherAttempts.get(ip);
  if (current && now < current.resetAt) {
    current.count += 1;
  } else {
    voucherAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  }
}

export function clearVoucherAttempts(ip: string): void {
  voucherAttempts.delete(ip);
}
