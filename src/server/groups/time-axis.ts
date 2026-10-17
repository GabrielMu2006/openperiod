import "server-only";
import type { GroupSnapshot } from "@/src/server/db/schema";

export interface GroupAxisInput {
  startDate: string | null;
  weekCount: number | null;
  timezone: string | null;
  snapshot: GroupSnapshot | null;
}

// D1 / ADR 0001：群组自有时间轴优先；列为空的历史群组回落旧逻辑一次
// （群主个人覆盖 → 学期行）。该 fallback 只保留一个版本，随后删除。
export function resolveGroupAxis(
  group: GroupAxisInput,
  semester: { startDate: string; weekCount: number; timezone: string },
  ownerOverride?: { startDate: string; weekCount: number } | null,
) {
  return {
    startDate: group.startDate ?? ownerOverride?.startDate ?? semester.startDate,
    weekCount: group.weekCount ?? ownerOverride?.weekCount ?? semester.weekCount,
    timezone: group.timezone ?? semester.timezone,
    snapshot: group.snapshot,
  };
}
