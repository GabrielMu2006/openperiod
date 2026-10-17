import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/src/server/db/schema";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { getScheduleHistory } from "./history";
import { assertCustomSemesterEditable } from "@/src/server/semesters/data";
import { getMySchedule } from "./data";

const client = new PGlite();
const database = drizzle(client, { schema });

// 换过学校的用户（T3.4 场景）：先在北大录入，再切到对外经贸
const USER = "30000000-0000-4000-8000-000000000001";
const OTHER = "30000000-0000-4000-8000-000000000002";

beforeAll(async () => {
  const journal = JSON.parse(await readFile(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) {
    await client.exec(await readFile(new URL(`../../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  }
  mocks.getDatabase.mockReturnValue(database);

  const [pkuSemester, uibeSemester, customSemester] = await database.insert(schema.semesters).values([
    { school: "PKU", academicYear: "2026–2027", semester: "秋季学期", startDate: "2026-09-07", weekCount: 16, scheduleId: "pku" },
    { school: "uibe", academicYear: "2026–2027", semester: "秋季学期", startDate: "2026-09-14", weekCount: 16, scheduleId: "uibe" },
    { school: "custom", academicYear: "2026–2027", semester: "秋季学期", startDate: "2026-09-07", weekCount: 16, scheduleId: "custom" },
  ]).returning();

  await database.insert(schema.users).values([
    { id: USER, email: "history-user@example.com", nickname: "换校同学", scheduleId: "uibe" },
    { id: OTHER, email: "history-other@example.com", nickname: "其他同学", scheduleId: "pku" },
  ]);

  // 北大旧课程（换学校前录入）
  const [oldCourse] = await database.insert(schema.courses).values({
    userId: USER, semesterId: pkuSemester.id, name: "北大旧课程",
  }).returning();
  await database.insert(schema.courseMeetings).values({
    courseId: oldCourse.id, weekday: 1, startPeriod: 3, endPeriod: 4, weeks: [1, 2],
  });
  // 对外经贸新课程（当前学校）
  const [newCourse] = await database.insert(schema.courses).values({
    userId: USER, semesterId: uibeSemester.id, name: "贸大新课程",
  }).returning();
  await database.insert(schema.courseMeetings).values({
    courseId: newCourse.id, weekday: 2, startPeriod: 1, endPeriod: 2, weeks: [1],
  });
  // 其他用户的课程：绝不能出现在 USER 的历史里
  await database.insert(schema.courses).values({
    userId: OTHER, semesterId: pkuSemester.id, name: "别人的课程",
  });
  // 自定义学期上的忙碌（T3.3 触发 409）
  await database.insert(schema.busyBlocks).values({
    userId: USER, semesterId: customSemester.id, kind: "ONE_TIME", weekday: 5, startPeriod: 1, endPeriod: 1, weeks: [1],
  });
}, 30_000);

afterAll(async () => client.close());

describe("历史学期只读视图（D3 / T3.1）", () => {
  it("按学校分组返回本人全部有数据的学期，并标记当前学期", async () => {
    const history = await getScheduleHistory(USER);
    // PKU 旧课程 + uibe 新课程 + custom 学期的忙碌，三个学期都算「有数据」
    expect(history).toHaveLength(3);

    const uibe = history.find((entry) => entry.school === "uibe")!;
    const pku = history.find((entry) => entry.school === "PKU")!;
    const custom = history.find((entry) => entry.school === "custom")!;
    expect(uibe.current).toBe(true);
    expect(pku.current).toBe(false);
    expect(custom.current).toBe(false);
    expect(uibe.courses[0]).toMatchObject({ name: "贸大新课程" });
    expect(uibe.courses[0].meetings[0]).toMatchObject({ weekday: "tuesday", startPeriod: 1, endPeriod: 2 });
    // 旧学校的课程完整保留、可查看
    expect(pku.courses[0]).toMatchObject({ name: "北大旧课程" });
    expect(pku.courses[0].meetings[0]).toMatchObject({ weekday: "monday", startPeriod: 3, endPeriod: 4 });
    // 不含其他用户的课程
    expect(pku.courses.every((course) => course.name !== "别人的课程")).toBe(true);
  });
});

describe("自定义作息保护（D3 / T3.3）", () => {
  it("自定义学期下有忙碌时拒绝修改作息（409）", async () => {
    await expect(assertCustomSemesterEditable(USER)).rejects.toMatchObject({ status: 409 });
  });

  it("清空后允许修改（此处验证判定逻辑，用无数据的其他用户）", async () => {
    await expect(assertCustomSemesterEditable(OTHER)).resolves.toBeUndefined();
  });
});

describe("换学校保留旧数据（D3 / T3.4）", () => {
  it("当前学校切换后：旧课程仍在原学期，当前课表只显示新学校", async () => {
    const schedule = await getMySchedule(USER);
    expect(schedule.semester.scheduleId).toBe("uibe");
    expect(schedule.courses.map((course) => course.name)).toEqual(["贸大新课程"]);

    // 即使再把 scheduleId 切回北大，两边数据都还在
    await database.update(schema.users).set({ scheduleId: "PKU" }).where(eq(schema.users.id, USER));
    const switchedBack = await getMySchedule(USER);
    expect(switchedBack.courses.map((course) => course.name)).toEqual(["北大旧课程"]);
    await database.update(schema.users).set({ scheduleId: "uibe" }).where(eq(schema.users.id, USER));

    const history = await getScheduleHistory(USER);
    expect(history).toHaveLength(3);
  });
});
