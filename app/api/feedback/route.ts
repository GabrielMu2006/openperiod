import { createHash } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { getDatabase } from "@/src/server/db";
import { feedback } from "@/src/server/db/schema";
import { getCurrentUser } from "@/src/server/auth/session";
import { consumePersistentAttempt } from "@/src/server/auth/rate-limit";
import { errorResponse, HttpError } from "@/src/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CONTENT = 2000;
const MAX_PER_WINDOW = 5;
const WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    // 持久限流（T1.7）：落 auth_rate_limits 表，重启/多实例仍生效；匿名按转发 IP 哈希
    const identity = user?.id
      ? `feedback:user:${user.id}`
      : `feedback:ip:${createHash("sha256").update(request.headers.get("x-forwarded-for") ?? "anonymous").digest("hex").slice(0, 32)}`;
    await consumePersistentAttempt(identity, {
      max: MAX_PER_WINDOW, windowMs: WINDOW_MS, message: "反馈太频繁了，请稍后再试",
    });

    const parsed = (await request.json().catch(() => null)) as { content?: unknown; page?: unknown } | null;
    const content = typeof parsed?.content === "string" ? parsed.content.trim() : "";
    if (content.length < 2) throw new HttpError(400, "反馈内容太短了");
    if (content.length > MAX_CONTENT) throw new HttpError(400, `反馈请控制在 ${MAX_CONTENT} 字以内`);
    const page = typeof parsed?.page === "string" ? parsed.page.slice(0, 120) : null;
    const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 512) || null;

    const [row] = await getDatabase()
      .insert(feedback)
      .values({ userId: user?.id ?? null, content, page, userAgent })
      .returning({ id: feedback.id });
    if (!row) throw new Error("Failed to save feedback");
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

// 保留 GET：给 admin 总览复用统计（不在公开场景使用）
export async function GET() {
  try {
    const [row] = await getDatabase()
      .select({ total: sql<number>`count(*)::int` })
      .from(feedback)
      .where(and(eq(feedback.handled, false), gt(feedback.createdAt, sql`now() - interval '30 days'`)));
    return Response.json({ unhandledRecent: row?.total ?? 0 });
  } catch (error) {
    return errorResponse(error);
  }
}
