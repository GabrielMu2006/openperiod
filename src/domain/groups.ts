import { randomInt } from "node:crypto";

const INVITE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

// 邀请码：加密随机源（node:crypto randomInt），10 位（31^10 ≈ 8.2e14 组合）；
// random 仍可注入用于测试（T1.7：旧实现是 Math.random 6 位）
export function generateInviteCode(
  random: () => number = () => randomInt(0, INVITE_ALPHABET.length) / INVITE_ALPHABET.length,
  length = 10,
) {
  return Array.from({ length }, () => {
    const index = Math.floor(random() * INVITE_ALPHABET.length);
    return INVITE_ALPHABET[Math.min(index, INVITE_ALPHABET.length - 1)];
  }).join("");
}

export function normalizeInviteCode(code: string) {
  return code.trim().toUpperCase();
}
