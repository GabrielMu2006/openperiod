import { getDatabase } from "@/src/server/db";
import { feedback } from "@/src/server/db/schema";
import { getCurrentUser } from "@/src/server/auth/session";
import { consumePersistentAttempt } from "@/src/server/auth/rate-limit";
import { anonymousClientIdentity } from "@/src/server/security/client-ip";
import { errorResponse, HttpError } from "@/src/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CONTENT = 2000;
const MAX_PER_WINDOW = 5;
const WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    // 持久限流（T1.7）：落 auth_rate_limits 表，重启/多实例仍生效；
    // 已登录按 user.id，匿名按转发链最后一跳（见 client-ip.ts），客户端伪造的前缀影响不了身份。
    const identity = user?.id
      ? `feedback:user:${user.id}`
      : `feedback:ip:${anonymousClientIdentity(request)}`;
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

// 不提供 GET：未处理数量只通过管理密钥保护的 GET /api/admin/feedback 读取。
