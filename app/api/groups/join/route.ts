import { joinGroup } from "@/src/server/groups/data";
import { joinGroupSchema } from "@/src/server/groups/validation";
import { getCurrentUser } from "@/src/server/auth/session";
import { consumePersistentAttempt } from "@/src/server/auth/rate-limit";
import { errorResponse } from "@/src/server/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });

    const parsed = joinGroupSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: "邀请码格式无效" }, { status: 400 });

    // 加入群组持久限流（T1.7）：防邀请码爆破，按账号 15 分钟 10 次
    await consumePersistentAttempt(`group-join:${user.id}`, {
      max: 10, windowMs: 15 * 60_000, message: "加入群组太频繁了，请 15 分钟后再试",
    });

    return Response.json({
      group: await joinGroup(user.id, parsed.data.code, parsed.data.privacyLevel),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
