import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCHEDULE,
  MAX_PERIOD_COUNT,
  PKU_SCHEDULE,
  findPresetBySchoolName,
  getScheduleById,
  getScheduleForSemester,
  listSchedulePresets,
  periodRangeIn,
  periodRangeMinutesIn,
  type SchedulePreset,
} from "./school-schedules";

function toMinutes(hhmm: string) {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

// 所有预设都必须满足的不变量：网格连续、时间单调不重叠、不超过全局节次上限
function expectValidPreset(preset: SchedulePreset) {
  expect(preset.rows.length, `${preset.id} 行数`).toBeGreaterThan(0);
  expect(preset.rows.length, `${preset.id} 行数上限`).toBeLessThanOrEqual(MAX_PERIOD_COUNT);
  preset.rows.forEach((row, index) => {
    expect(row.period, `${preset.id} 第 ${index + 1} 行节次号`).toBe(index + 1);
    expect(toMinutes(row.end), `${preset.id} 第 ${row.period} 节结束`).toBeGreaterThan(toMinutes(row.start));
    if (index > 0) {
      const previous = preset.rows[index - 1];
      expect(toMinutes(row.start), `${preset.id} 第 ${row.period} 节开始`).toBeGreaterThanOrEqual(toMinutes(previous.end));
    }
  });
  if (preset.kind === "block") {
    expect(preset.blocks?.length, `${preset.id} 大节数`).toBeGreaterThan(0);
    preset.blocks?.forEach((block) => {
      expect(block.from, `${preset.id} ${block.label} 起点`).toBeGreaterThanOrEqual(1);
      expect(block.to, `${preset.id} ${block.label} 终点`).toBeLessThanOrEqual(preset.rows.length);
      expect(block.to, `${preset.id} ${block.label} 终点`).toBeGreaterThanOrEqual(block.from);
    });
  }
}

describe("school-schedules", () => {
  it("所有内置预设都满足网格不变量", () => {
    for (const preset of listSchedulePresets()) expectValidPreset(preset);
  });

  it("向导提交收录的中北大学、山东医药大学、澳门科技大学可按预设 id 命中，行数与审核通过的提交一致", () => {
    // 管理页「完成迁移」要求 getScheduleById(id).id === id，再按节次号原样搬课：
    // 三份已通过的提交分别是 9、12、3 节，预设行数必须相同，否则越界节次会在共同空闲里被静默跳过
    expect(getScheduleById("nuc")).toMatchObject({ id: "nuc", school: "中北大学", kind: "period" });
    expect(getScheduleById("nuc").rows).toHaveLength(9);
    expect(getScheduleById("sdmu")).toMatchObject({ id: "sdmu", school: "山东医药大学", kind: "period" });
    expect(getScheduleById("sdmu").rows).toHaveLength(12);
    expect(getScheduleById("must")).toMatchObject({ id: "must", school: "澳门科技大学", kind: "period" });
    expect(getScheduleById("must").rows).toEqual([
      { period: 1, start: "09:00", end: "11:50" },
      { period: 2, start: "12:30", end: "15:20" },
      { period: 3, start: "15:30", end: "18:20" },
    ]);
  });

  it("按学校名称唯一对应预设；名称对不上或同名有多套作息时不自动对应", () => {
    // 管理页「学校候选」据此自动对应收录预设，项目所有者不必手填 id
    expect(findPresetBySchoolName("中北大学")?.id).toBe("nuc");
    expect(findPresetBySchoolName(" 山东医药大学 ")?.id).toBe("sdmu");
    expect(findPresetBySchoolName("澳门科技大学")?.id).toBe("must");
    expect(findPresetBySchoolName("北京大学")).toBe(PKU_SCHEDULE);
    expect(findPresetBySchoolName("测试学校（候选）")).toBeNull();
    // 注册表里同名多套作息（夏/冬、校区）的学校必须退回手填，不能随便挑一套
    const all = listSchedulePresets();
    const duplicated = [...new Set(all.filter((preset) => all.filter((other) => other.school === preset.school).length > 1).map((preset) => preset.school))];
    expect(duplicated.length).toBeGreaterThan(0);
    for (const school of duplicated) expect(findPresetBySchoolName(school)).toBeNull();
  });

  it("未知或空的 scheduleId 回落到北大默认", () => {
    expect(getScheduleById(null)).toBe(DEFAULT_SCHEDULE);
    expect(getScheduleById("nope")).toBe(DEFAULT_SCHEDULE);
    expect(getScheduleById(PKU_SCHEDULE.id)).toBe(PKU_SCHEDULE);
    expect(getScheduleForSemester(undefined)).toBe(DEFAULT_SCHEDULE);
    expect(getScheduleForSemester({ scheduleId: null }).id).toBe("pku");
  });

  it("北大节次时间与旧 period-times 行为一致", () => {
    expect(periodRangeIn(PKU_SCHEDULE, 3, 4)).toEqual({ start: "10:10", end: "12:00" });
    expect(periodRangeMinutesIn(PKU_SCHEDULE, 1, 2)).toEqual({ startMin: 480, endMin: 590 });
    expect(periodRangeIn(PKU_SCHEDULE, 0, 2)).toBeNull();
    expect(periodRangeIn(PKU_SCHEDULE, 11, 13)).toBeNull();
  });
});
