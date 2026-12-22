import { createGroup, listGroupsForUser } from "@/src/server/groups/data";
import { createGroupSchema } from "@/src/server/groups/validation";
import { getCurrentUser } from "@/src/server/auth/session";
import { getEffectiveUserSemester } from "@/src/server/semesters/data";
import { errorResponse } from "@/src/server/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    // 查看者自己的教学周（按本人学校学期/覆盖计算），供「群第 Y 周 · 你的第 X 周」并排展示
    const { currentWeek } = await getEffectiveUserSemester(user.id, user.scheduleId);
    return Response.json({
      groups: await listGroupsForUser(user.id, {
        includeArchived: new URL(request.url).searchParams.get("includeArchived") === "1",
      }),
      defaultPrivacyLevel: user.defaultPrivacyLevel,
      viewerWeek: currentWeek,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });

    const parsed = createGroupSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: "群组信息无效" }, { status: 400 });

    const group = await createGroup(user.id, parsed.data.name, parsed.data.privacyLevel);
    return Response.json({ group }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
