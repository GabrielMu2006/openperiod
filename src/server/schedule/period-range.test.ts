import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/src/server/db/schema";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { createBusyBlock, createCourse, updateBusyBlock, updateCourse } from "./data";

const client = new PGlite();
const database = drizzle(client, { schema });

// 12 节默认作息（PKU）vs 12/16 节自定义作息用户：越界节次必须在服务端按实际行数拒绝（T1.1）
const PKU_USER = "00000000-0000-4000-8000-0000000001a1";
const CUSTOM_USER = "00000000-0000-4000-8000-0000000001a2";
const CUSTOM16_USER = "00000000-0000-4000-8000-0000000001a3";
const CUSTOM_ROWS = Array.from({ length: 12 }, (_, index) => ({
  start: `${String(8 + index).padStart(2, "0")}:00`,
  end: `${String(8 + index).padStart(2, "0")}:50`,
}));
const CUSTOM16_ROWS = Array.from({ length: 16 }, (_, index) => ({
  start: `${String(8 + index).padStart(2, "0")}:00`,
  end: `${String(8 + index).padStart(2, "0")}:45`,
}));

beforeAll(async () => {
  // All migrations run in an ephemeral PostgreSQL engine; DATABASE_URL is never used.
  const journal = JSON.parse(await readFile(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) {
    await client.exec(await readFile(new URL(`../../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  }
  mocks.getDatabase.mockReturnValue(database);

  await database.insert(schema.semesters).values([
    { school: "PKU", academicYear: "2026–2027", semester: "秋季学期", startDate: "2026-09-07", weekCount: 16, scheduleId: "pku" },
    { school: "custom", academicYear: "2026–2027", semester: "秋季学期", startDate: "2026-09-07", weekCount: 16, scheduleId: "custom" },
  ]);
  await database.insert(schema.users).values([
    { id: PKU_USER, email: "period-range-pku@example.com", nickname: "十二节同学", scheduleId: "pku" },
    { id: CUSTOM_USER, email: "period-range-custom@example.com", nickname: "十二节自定义", scheduleId: "custom" },
    { id: CUSTOM16_USER, email: "period-range-custom16@example.com", nickname: "十六节自定义", scheduleId: "custom" },
  ]);
  await database.insert(schema.customSchedules).values([
    { userId: CUSTOM_USER, academicYear: "2026–2027", semester: "秋季学期", scheduleRows: CUSTOM_ROWS },
    { userId: CUSTOM16_USER, academicYear: "2026–2027", semester: "秋季学期", scheduleRows: CUSTOM16_ROWS },
  ]);
}, 30_000);

afterAll(async () => client.close());

describe("课程/忙碌节次按实际作息行数校验（T1.1）", () => {
  it("12 节自定义作息：第 12 节可以保存", async () => {
    const block = await createBusyBlock(CUSTOM_USER, {
      kind: "ONE_TIME", weekday: "monday", startPeriod: 12, endPeriod: 12, weeks: [1],
    });
    expect(block.id).toBeTruthy();

    const course = await createCourse(CUSTOM_USER, {
      name: "第十二节有课",
      meetings: [{ weekday: "tuesday", startPeriod: 11, endPeriod: 12, weeks: [1] }],
    });
    expect(course.id).toBeTruthy();
  });

  it("12 节自定义作息：第 13 节及以后被拒绝（400）", async () => {
    await expect(createBusyBlock(CUSTOM_USER, {
      kind: "ONE_TIME", weekday: "monday", startPeriod: 12, endPeriod: 13, weeks: [1],
    })).rejects.toMatchObject({ status: 400 });

    await expect(createBusyBlock(CUSTOM_USER, {
      kind: "RECURRING", weekday: "monday", startPeriod: 13, endPeriod: 14, weeks: [1, 2],
    })).rejects.toMatchObject({ status: 400 });

    await expect(createCourse(CUSTOM_USER, {
      name: "越界课程",
      meetings: [{ weekday: "monday", startPeriod: 1, endPeriod: 13, weeks: [1] }],
    })).rejects.toMatchObject({ status: 400 });
  });

  it("更新忙碌/课程同样按行数校验", async () => {
    const block = await createBusyBlock(CUSTOM_USER, {
      kind: "RECURRING", weekday: "wednesday", startPeriod: 1, endPeriod: 2, weeks: [1, 2],
    });
    await expect(updateBusyBlock(CUSTOM_USER, block.id, {
      kind: "RECURRING", weekday: "wednesday", startPeriod: 12, endPeriod: 13, weeks: [1, 2],
    })).rejects.toMatchObject({ status: 400 });

    const course = await createCourse(CUSTOM_USER, {
      name: "可更新课程",
      meetings: [{ weekday: "friday", startPeriod: 1, endPeriod: 2, weeks: [1] }],
    });
    await expect(updateCourse(CUSTOM_USER, course.id, {
      name: "可更新课程",
      meetings: [{ weekday: "friday", startPeriod: 12, endPeriod: 13, weeks: [1] }],
    })).rejects.toMatchObject({ status: 400 });
  });

  it("12 节默认作息（PKU）：第 12 节可以保存，第 13 节被拒绝", async () => {
    const block = await createBusyBlock(PKU_USER, {
      kind: "ONE_TIME", weekday: "monday", startPeriod: 12, endPeriod: 12, weeks: [1],
    });
    expect(block.id).toBeTruthy();

    await expect(createBusyBlock(PKU_USER, {
      kind: "ONE_TIME", weekday: "tuesday", startPeriod: 12, endPeriod: 13, weeks: [1],
    })).rejects.toMatchObject({ status: 400 });
  });

  it("16 节自定义作息：第 16 节可以保存，第 17 节被拒绝", async () => {
    const block = await createBusyBlock(CUSTOM16_USER, {
      kind: "ONE_TIME", weekday: "monday", startPeriod: 16, endPeriod: 16, weeks: [1],
    });
    expect(block.id).toBeTruthy();

    await expect(createBusyBlock(CUSTOM16_USER, {
      kind: "ONE_TIME", weekday: "tuesday", startPeriod: 16, endPeriod: 17, weeks: [1],
    })).rejects.toMatchObject({ status: 400 });
  });
});
