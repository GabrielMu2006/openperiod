import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/src/server/db/schema";
import { getScheduleById, toScheduleDTO } from "@/src/config/school-schedules";
import type { ImportCourseDraft, ImportPreviewPayload } from "@/src/domain/import";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { confirmImport, createImportPreview } from "@/src/server/imports/data";
import { createBusyBlock, createCourse, getMySchedule, setSemesterConfirmedEmpty } from "./data";

const client = new PGlite();
const database = drizzle(client, { schema });
const USER = "00000000-0000-4000-8000-0000000003a1";

beforeAll(async () => {
  const journal = JSON.parse(await readFile(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) {
    await client.exec(await readFile(new URL(`../../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  }
  mocks.getDatabase.mockReturnValue(database);
}, 30_000);

beforeEach(async () => {
  await client.exec("TRUNCATE users, semesters CASCADE");
  await database.insert(schema.users).values({
    id: USER, email: "confirm-cleanup@example.com", nickname: "无课确认测试", scheduleId: "pku",
  });
});

afterAll(async () => client.close());

function draft(name: string): ImportCourseDraft {
  return {
    id: `draft-${name}`,
    name,
    meetings: [{ id: `meeting-${name}`, weekday: "monday", startPeriod: 3, endPeriod: 4, weeks: [1], source: "T1.5 test" }],
  };
}

function previewPayload(): ImportPreviewPayload {
  return {
    provider: "PKU_EXCEL",
    format: "ROW",
    schedule: toScheduleDTO(getScheduleById("pku")),
    courses: [],
    warnings: [],
    stats: { courseCount: 0, meetingCount: 0, warningCount: 0 },
  };
}

describe("新增课程/忙碌/导入撤销「本学期无课」确认（T1.5）", () => {
  it("确认无课后新增课程，确认状态被清除", async () => {
    await setSemesterConfirmedEmpty(USER, true);
    expect((await getMySchedule(USER)).confirmedEmpty).toBe(true);

    await createCourse(USER, { name: "新课程", meetings: [{ weekday: "monday", startPeriod: 1, endPeriod: 1, weeks: [1] }] });
    expect((await getMySchedule(USER)).confirmedEmpty).toBe(false);
  });

  it("确认无课后新增忙碌，确认状态同样被清除", async () => {
    await setSemesterConfirmedEmpty(USER, true);

    await createBusyBlock(USER, { kind: "ONE_TIME", weekday: "friday", startPeriod: 1, endPeriod: 1, weeks: [2] });
    expect((await getMySchedule(USER)).confirmedEmpty).toBe(false);
  });

  it("导入课程撤销确认；空导入不撤销", async () => {
    await setSemesterConfirmedEmpty(USER, true);
    const preview = await createImportPreview(USER, previewPayload(), "pku");
    await confirmImport(USER, preview.id, [draft("导入课程")]);
    expect((await getMySchedule(USER)).confirmedEmpty).toBe(false);

    await setSemesterConfirmedEmpty(USER, true);
    const emptyPreview = await createImportPreview(USER, previewPayload(), "pku");
    await confirmImport(USER, emptyPreview.id, []);
    expect((await getMySchedule(USER)).confirmedEmpty).toBe(true);
  });
});
