import { getScheduleHistory } from "@/src/server/schedule/history";
import { getCurrentUser } from "@/src/server/auth/session";
import { errorResponse } from "@/src/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// D3（T3.1）：历史学期/学校只读视图。只返回本人数据；无任何写语义。
export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    return Response.json({ semesters: await getScheduleHistory(user.id) });
  } catch (error) {
    return errorResponse(error);
  }
}
