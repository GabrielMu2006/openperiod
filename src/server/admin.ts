import { timingSafeEqual } from "node:crypto";
import { HttpError } from "@/src/server/http";
import { consumePersistentAttempt } from "@/src/server/auth/rate-limit";
import { anonymousClientIdentity } from "@/src/server/security/client-ip";

// /admin 系列接口共用的密钥校验：未配置或不对一律拒绝，错误时小幅延迟防暴力尝试。
export function adminKeyMatches(provided: string, expected: string | undefined) {
  if (!expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

// 密钥错误计入持久限流：落在 auth_rate_limits 表，重启/多实例不清零。
// 只在失败时计数，正确密钥不消耗额度；同 IP 15 分钟内错 10 次后锁定。
const ADMIN_MAX_FAILURES = 10;
const ADMIN_WINDOW_MS = 15 * 60_000;

export async function rejectUnlessAdmin(request: Request): Promise<Response | null> {
  const provided = request.headers.get("x-admin-key") ?? "";
  if (adminKeyMatches(provided, process.env.ADMIN_KEY)) return null;
  try {
    await consumePersistentAttempt(`admin:key:${anonymousClientIdentity(request)}`, {
      max: ADMIN_MAX_FAILURES, windowMs: ADMIN_WINDOW_MS, message: "管理密钥尝试过于频繁，请 15 分钟后再试",
    });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: 429 });
    throw error;
  }
  await new Promise((resolve) => setTimeout(resolve, 400));
  return Response.json({ error: "管理密钥未配置或不正确" }, { status: 401 });
}
