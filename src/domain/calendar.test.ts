import { describe, expect, it } from "vitest";
import {
  getTeachingWeekForStart,
  isBeforeSemesterStart,
  longMonthDayLabel,
  monthDayLabel,
  weekOneMonday,
  weekdayDate,
} from "./calendar";

// D2：开学日不约定周一；第 1 周 = 包含开学日的自然周（周一–周日）
describe("自然周日历（D2）", () => {
  it("周一开学：行为与旧的「开学日=第 1 周周一」完全一致", () => {
    expect(new Date(weekOneMonday("2026-09-07")!).toISOString()).toBe("2026-09-07T00:00:00.000Z");
    expect(monthDayLabel("2026-09-07", 1, 0)).toBe("9/7");
    expect(monthDayLabel("2026-09-07", 2, 0)).toBe("9/14");
    expect(monthDayLabel("2026-09-07", 16, 6)).toBe("12/27");
    expect(isBeforeSemesterStart("2026-09-07", 1, 0)).toBe(false);
  });

  it("周三开学：第 1 周从 8/31（周一）起算，第 2 周周一是 9/7 而不是 9/9", () => {
    const start = "2026-09-02"; // 周三
    expect(new Date(weekOneMonday(start)!).toISOString()).toBe("2026-08-31T00:00:00.000Z");
    expect(monthDayLabel(start, 1, 0)).toBe("8/31");
    expect(monthDayLabel(start, 1, 2)).toBe("9/2");
    expect(monthDayLabel(start, 2, 0)).toBe("9/7");
    expect(monthDayLabel(start, 2, 2)).toBe("9/9");
    // 旧公式（startDate 直加）会把第 2 周周一错标成 9/9
  });

  it("开学日之前的周一/周二标记「未开学」，但显示真实日期", () => {
    const start = "2026-09-02";
    expect(isBeforeSemesterStart(start, 1, 0)).toBe(true);
    expect(isBeforeSemesterStart(start, 1, 1)).toBe(true);
    expect(isBeforeSemesterStart(start, 1, 2)).toBe(false);
    expect(monthDayLabel(start, 1, 0)).toBe("8/31");
  });

  it("周日开学：第 1 周为开学日所在的整周", () => {
    const start = "2026-09-06"; // 周日
    expect(monthDayLabel(start, 1, 0)).toBe("8/31");
    expect(monthDayLabel(start, 1, 6)).toBe("9/6");
    expect(monthDayLabel(start, 2, 0)).toBe("9/7");
  });

  it("非法开学日不抛异常，返回空标签 / null", () => {
    expect(weekOneMonday("not-a-date")).toBeNull();
    expect(weekdayDate("not-a-date", 1, 0)).toBeNull();
    expect(monthDayLabel("not-a-date", 1, 0)).toBe("");
    expect(longMonthDayLabel("not-a-date", 1, 0)).toBe("");
    expect(isBeforeSemesterStart("not-a-date", 1, 0)).toBe(false);
  });

  it("getTeachingWeekForStart：周一开学与旧实现一致", () => {
    expect(getTeachingWeekForStart("2026-09-07", 16, new Date("2026-09-07T12:00:00+08:00"))).toBe(1);
    expect(getTeachingWeekForStart("2026-09-07", 16, new Date("2026-10-06T12:00:00+08:00"))).toBe(5);
    expect(getTeachingWeekForStart("2026-09-07", 16, new Date("2025-01-01T00:00:00+08:00"))).toBe(1);
    expect(getTeachingWeekForStart("2026-09-07", 16, new Date("2027-12-31T00:00:00+08:00"))).toBe(16);
  });

  it("getTeachingWeekForStart：非周一开学按自然周对齐，开学前仍属第 1 周", () => {
    const start = "2026-09-02"; // 周三
    // 开学前的周一/周二：第 1 周
    expect(getTeachingWeekForStart(start, 16, new Date("2026-08-31T12:00:00+08:00"))).toBe(1);
    expect(getTeachingWeekForStart(start, 16, new Date("2026-09-01T12:00:00+08:00"))).toBe(1);
    // 开学当天：第 1 周
    expect(getTeachingWeekForStart(start, 16, new Date("2026-09-02T12:00:00+08:00"))).toBe(1);
    // 下一自然周（9/7 周一）：第 2 周（旧实现此时仍算第 1 周）
    expect(getTeachingWeekForStart(start, 16, new Date("2026-09-07T12:00:00+08:00"))).toBe(2);
    expect(getTeachingWeekForStart(start, 16, new Date("2026-09-13T23:00:00+08:00"))).toBe(2);
    expect(getTeachingWeekForStart(start, 16, new Date("2026-09-14T00:30:00+08:00"))).toBe(3);
    expect(getTeachingWeekForStart(start, 16, new Date("2027-12-31T00:00:00+08:00"))).toBe(16);
  });
});
