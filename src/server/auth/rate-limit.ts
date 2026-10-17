import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDatabase } from "@/src/server/db";
import { authRateLimits } from "@/src/server/db/schema";
import { HttpError } from "@/src/server/http";

export async function consumeAuthAttempt(kind: "login" | "request" | "verify", email: string) {
  const key = `${kind}:${createHash("sha256").update(email).digest("hex")}`;
  await consumePersistentAttempt(key, {
    max: 10, windowMs: 15 * 60_000, message: "尝试过于频繁，请 15 分钟后再试",
  });
}

// 通用持久限流（T1.7）：落在 auth_rate_limits 表，重启/多实例仍生效。
// 同一进程内的 Map 限流在重启后清零，不能作为长期方案。
export async function consumePersistentAttempt(
  key: string,
  options: { max: number; windowMs: number; message: string },
) {
  const now = new Date();
  const resetAt = new Date(now.getTime() + options.windowMs);
  // This statement commits separately, including when the later operation fails.
  const [allowed] = await getDatabase().insert(authRateLimits).values({ key, count: 1, resetAt })
    .onConflictDoUpdate({
      target: authRateLimits.key,
      set: {
        count: sql`case when ${authRateLimits.resetAt} <= ${now.toISOString()} then 1 else ${authRateLimits.count} + 1 end`,
        resetAt: sql`case when ${authRateLimits.resetAt} <= ${now.toISOString()} then ${resetAt.toISOString()}::timestamptz else ${authRateLimits.resetAt} end`,
      },
      setWhere: sql`${authRateLimits.resetAt} <= ${now.toISOString()} or ${authRateLimits.count} < ${options.max}`,
    }).returning({ key: authRateLimits.key });
  if (!allowed) throw new HttpError(429, options.message);
}
