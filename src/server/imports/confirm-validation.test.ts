import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/src/server/db/schema";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { confirmImport, createImportPreview } from "./data";
import { PKU_SCHEDULE } from "@/src/config/school-schedules";
import type { ImportCourseDraft, ImportPreviewPayload } from "@/src/domain/import";

const client = new PGlite();
const database = drizzle(client, { schema });

// 回归（SCH-03 / OP-02、OP-03）：确认导入按预览目标学期的作息行数拒绝越界节次，
// 按目标学期周数拒绝越界周次；校验失败不消耗预览，修正后同一预览仍可确认。
const USER = "00000000-0000-4000-8000-000000000c01";
const USER2 = "00000000-0000-4000-8000-000000000c02";

function previewPayload(): ImportPreviewPayload {
  return {
    provider: "PKU_EXCEL",
    format: "ROW",
    scheduleId: "pku",
    // 预览页展示的作息快照：北大 12 节
    schedule: { id: "pku", school: "北京大学", kind: "period", rows: PKU_SCHEDULE.rows.map((row) => ({ ...row })) },
    courses: [],
    warnings: [],
    stats: { courseCount: 0, meetingCount: 0, warningCount: 0 },
  };
}

function draft(meetings: ImportCourseDraft["meetings"], overrides: Partial<ImportCourseDraft> = {}): ImportCourseDraft {
  return { id: "c1", name: "测试课程", meetings, ...overrides };
}

beforeAll(async () => {
  const journal = JSON.parse(await readFile(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) {
    await client.exec(await readFile(new URL(`../../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  }
  mocks.getDatabase.mockReturnValue(database);
  await database.insert(schema.users).values([
    { id: USER, email: "confirm-c01@example.com", nickname: "确认校验一", defaultPrivacyLevel: 2, scheduleId: "pku" },
    { id: USER2, email: "confirm-c02@example.com", nickname: "确认校验二", defaultPrivacyLevel: 2, scheduleId: "pku" },
  ]);
}, 30_000);

afterAll(async () => client.close());

describe("确认导入按目标学期作息校验节次与周次（SCH-03）", () => {
  it("节次超出目标学期作息行数（北大 12 节写第 13 节）返回 400，预览不被消耗", async () => {
    const preview = await createImportPreview(USER, previewPayload(), "pku");
    await expect(confirmImport(USER, preview.id, [
      draft([{ id: "m1", weekday: "monday", startPeriod: 12, endPeriod: 13, weeks: [1], source: "ROW" }]),
    ])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("节次超出目标学期作息范围") });

    // 校验失败时事务回滚：预览未被消费，同一预览用合法草稿仍能确认成功
    const result = await confirmImport(USER, preview.id, [
      draft([{ id: "m1", weekday: "monday", startPeriod: 12, endPeriod: 12, weeks: [1], source: "ROW" }]),
    ]);
    expect(result.courseCount).toBe(1);
    expect(result.meetingCount).toBe(1);
    const [course] = await database.select().from(schema.courses).where(eq(schema.courses.userId, USER));
    expect(course).toBeTruthy();
  });

  it("开始节次低于 1 同样拒绝", async () => {
    const preview = await createImportPreview(USER2, previewPayload(), "pku");
    await expect(confirmImport(USER2, preview.id, [
      draft([{ id: "m1", weekday: "monday", startPeriod: 0, endPeriod: 2, weeks: [1], source: "ROW" }]),
    ])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("节次超出目标学期作息范围") });
  });

  it("周次超出目标学期周数（16 周学期写第 17 周）返回 400", async () => {
    const preview = await createImportPreview(USER, previewPayload(), "pku");
    await expect(confirmImport(USER, preview.id, [
      draft([{ id: "m1", weekday: "monday", startPeriod: 1, endPeriod: 2, weeks: [17], source: "ROW" }]),
    ])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("周次超出本学期范围") });
  });

  it("确认是一次性的：同一 previewId 第二次确认返回 404", async () => {
    const preview = await createImportPreview(USER2, previewPayload(), "pku");
    await confirmImport(USER2, preview.id, [
      draft([{ id: "m1", weekday: "tuesday", startPeriod: 1, endPeriod: 2, weeks: [1], source: "ROW" }]),
    ]);
    await expect(confirmImport(USER2, preview.id, [
      draft([{ id: "m1", weekday: "tuesday", startPeriod: 1, endPeriod: 2, weeks: [1], source: "ROW" }]),
    ])).rejects.toMatchObject({ status: 404 });
  });
});
