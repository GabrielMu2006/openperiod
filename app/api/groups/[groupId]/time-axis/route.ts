import { z } from "zod";
import { validateCustomRows } from "@/src/config/school-schedules";
import { getCurrentUser } from "@/src/server/auth/session";
import { errorResponse, HttpError } from "@/src/server/http";
import { updateGroupTimeAxis } from "@/src/server/groups/data";

export const runtime = "nodejs";

const groupIdSchema = z.uuid();

// D1（T2.4）：群主显式修改群组时间轴。影响预览与二次确认在 UI 层完成；
// 服务端负责校验：日期合法、周数 1–52、时区受 Intl 支持、作息行 1–16 行且单调。
const bodySchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "开学日格式应为 YYYY-MM-DD"),
  weekCount: z.number().int().min(1).max(52),
  timezone: z.string().min(1).max(64),
  rows: z.array(z.object({ start: z.string(), end: z.string(), label: z.string().optional() })).min(1).max(16),
});

export async function PUT(
  request: Request,
  context: { params: Promise<{ groupId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });

    const { groupId } = await context.params;
    if (!groupIdSchema.safeParse(groupId).success) {
      return Response.json({ error: "群组 ID 无效" }, { status: 400 });
    }
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: "群组时间轴设置无效" }, { status: 400 });

    const startDate = Date.parse(`${parsed.data.startDate}T00:00:00Z`);
    if (Number.isNaN(startDate)) return Response.json({ error: "开学日日期无效" }, { status: 400 });
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: parsed.data.timezone });
    } catch {
      throw new HttpError(400, "时区无效");
    }
    const rows = parsed.data.rows.map((row) => ({ start: row.start.trim(), end: row.end.trim(), ...(row.label ? { label: row.label.trim() } : {}) }));
    const verdict = validateCustomRows(rows);
    if (!verdict.ok) return Response.json({ error: verdict.message }, { status: 400 });

    return Response.json({
      timeAxis: await updateGroupTimeAxis(user.id, groupId, {
        startDate: parsed.data.startDate,
        weekCount: parsed.data.weekCount,
        timezone: parsed.data.timezone,
        rows,
      }),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
