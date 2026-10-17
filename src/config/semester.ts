import type { Semester } from "@/src/domain/schedule";
import { getTeachingWeekForStart } from "@/src/domain/calendar";

export const DEFAULT_SEMESTER: Semester = {
  id: "pku-2026-fall",
  school: "PKU",
  academicYear: "2026–2027",
  semester: "秋季学期",
  startDate: process.env.OPENPERIOD_SEMESTER_START ?? "2026-09-07",
  weekCount: 16,
  timezone: "Asia/Shanghai",
};

// D2：周次按「开学日所在自然周」对齐，算法统一在 src/domain/calendar.ts，
// 服务端与前端共用同一份实现；这里只保留学期形状的入口。
export function getTeachingWeek(semester: Semester, now = new Date()): number {
  return getTeachingWeekForStart(semester.startDate, semester.weekCount, now);
}
