// D2：开学日不约定周一。第 1 周 = 包含开学日的自然周（周一–周日）；
// 开学日之前的日期仍属于第 1 周，但标记「未开学」。
// 服务端（周次换算）与前端（日期标签）必须共用本模块，不允许各自再算一套。

const DAY_MS = 24 * 60 * 60 * 1000;

/** 开学日所在自然周的周一（UTC 零点毫秒）；startDate 形如 2026-09-07，非法时返回 null */
export function weekOneMonday(startDate: string): number | null {
  const base = Date.parse(`${startDate}T00:00:00Z`);
  if (Number.isNaN(base)) return null;
  // getUTCDay(): 0=周日 … 6=周六；换算成 0=周一
  const isoWeekday = (new Date(base).getUTCDay() + 6) % 7;
  return base - isoWeekday * DAY_MS;
}

/** 第 N 周星期 X（weekdayIndex 0=周一）的 UTC 日期；开学日非法时返回 null */
export function weekdayDate(startDate: string, week: number, weekdayIndex: number): Date | null {
  const monday = weekOneMonday(startDate);
  if (monday === null) return null;
  return new Date(monday + ((week - 1) * 7 + weekdayIndex) * DAY_MS);
}

/** 短日期标签，如「9/7」；开学日非法时返回空串 */
export function monthDayLabel(startDate: string, week: number, weekdayIndex: number): string {
  const date = weekdayDate(startDate, week, weekdayIndex);
  return date ? `${date.getUTCMonth() + 1}/${date.getUTCDate()}` : "";
}

/** 长日期标签，如「9月7日」；开学日非法时返回空串 */
export function longMonthDayLabel(startDate: string, week: number, weekdayIndex: number): string {
  const date = weekdayDate(startDate, week, weekdayIndex);
  return date ? `${date.getUTCMonth() + 1}月${date.getUTCDate()}日` : "";
}

/** 该格日期早于开学日 → 尚未开学（仍显示真实日期） */
export function isBeforeSemesterStart(startDate: string, week: number, weekdayIndex: number): boolean {
  const date = weekdayDate(startDate, week, weekdayIndex);
  if (!date) return false;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  return !Number.isNaN(start) && date.getTime() < start;
}

/**
 * 当前教学周：按「开学日所在自然周的周一」对齐，早于第 1 周按 1，超出 weekCount 截断。
 * 时区语义与旧实现一致：以 +08:00 的当日零点为一天起点（当前所有学期均为 Asia/Shanghai）。
 */
export function getTeachingWeekForStart(startDate: string, weekCount: number, now = new Date()): number {
  const monday = weekOneMonday(startDate);
  if (monday === null) throw new Error("Invalid semester start date");
  const mondayCst = Date.parse(`${new Date(monday).toISOString().slice(0, 10)}T00:00:00+08:00`);
  const rawWeek = Math.floor((now.getTime() - mondayCst) / (DAY_MS * 7)) + 1;
  return Math.min(weekCount, Math.max(1, rawWeek));
}
