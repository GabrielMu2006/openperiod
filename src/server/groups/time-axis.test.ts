import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/src/server/db/schema";
import { DEFAULT_SEMESTER } from "@/src/config/semester";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { createGroup, transferGroupOwnership, updateGroupTimeAxis } from "./data";
import { getGroupAvailability } from "@/src/server/availability/data";
import { listGroupsForUser } from "@/src/server/groups/data";
import { setUserSemesterSetting } from "@/src/server/semesters/data";

const client = new PGlite();
const database = drizzle(client, { schema });

const OWNER = "20000000-0000-4000-8000-000000000001";
const MEMBER = "20000000-0000-4000-8000-000000000002";

beforeAll(async () => {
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
    { id: OWNER, email: "axis-owner@example.com", nickname: "群主", scheduleId: "pku" },
    { id: MEMBER, email: "axis-member@example.com", nickname: "成员", scheduleId: "pku" },
  ]);
}, 30_000);

afterAll(async () => client.close());

describe("群组自有时间轴（D1 / ADR 0001）", () => {
  it("创建群组时复制创建者当前生效设置（个人覆盖 + 作息快照）", async () => {
    await setUserSemesterSetting(OWNER, { startDate: "2026-09-14", weekCount: 18 });

    const group = await createGroup(OWNER, "D1 新群", null);
    const [stored] = await database.select().from(schema.groups).where(eq(schema.groups.id, group.id));
    expect(stored.startDate).toBe("2026-09-14");
    expect(stored.weekCount).toBe(18);
    expect(stored.timezone).toBe("Asia/Shanghai");
    expect(stored.scheduleSnapshot?.scheduleId).toBe("pku");
    expect(stored.scheduleSnapshot?.rows).toHaveLength(12); // PKU 预设 12 节
  });

  it("群主之后修改个人设置，不再影响已建群组", async () => {
    await setUserSemesterSetting(OWNER, { startDate: "2026-09-21", weekCount: 20 });

    const groups = await listGroupsForUser(OWNER);
    const group = groups.find((item) => item.name === "D1 新群")!;
    // 群组仍用创建时的 2026-09-14 / 18 周
    expect(group.semester.startDate).toBe("2026-09-14");
    expect(group.semester.weekCount).toBe(18);
    // 第 18 周可查、第 19 周超界（若跟随群主就是 20 周）
    await expect(getGroupAvailability(OWNER, group.id, 18, [OWNER])).resolves.toMatchObject({ week: 18 });
    await expect(getGroupAvailability(OWNER, group.id, 19, [OWNER])).rejects.toMatchObject({ status: 400 });
  });

  it("历史群组（时间轴列为空）回落群主覆盖，读取一个版本的旧行为", async () => {
    const [semester] = await database.select().from(schema.semesters).where(eq(schema.semesters.school, "PKU"));
    const [legacy] = await database.insert(schema.groups).values({
      name: "0014 之前的历史群", inviteCode: "LEGACY001", ownerId: OWNER, semesterId: semester.id,
    }).returning();
    await database.insert(schema.groupMembers).values({ groupId: legacy.id, userId: OWNER, role: "OWNER" });

    const availability = await getGroupAvailability(OWNER, legacy.id, 20, [OWNER]);
    expect(availability.week).toBe(20); // 群主覆盖是 20 周（学期行只有 16）
    await expect(getGroupAvailability(OWNER, legacy.id, 21, [OWNER])).rejects.toMatchObject({ status: 400 });
  });

  it("群主设置显式修改时间轴；非群主 403；修改后群主个人设置彻底不再影响", async () => {
    const groups = await listGroupsForUser(OWNER);
    const group = groups.find((item) => item.name === "D1 新群")!;

    await expect(updateGroupTimeAxis(MEMBER, group.id, {
      startDate: "2026-10-12", weekCount: 8, timezone: "UTC",
      rows: [{ start: "08:00", end: "08:50" }],
    })).rejects.toMatchObject({ status: 403 });

    const updated = await updateGroupTimeAxis(OWNER, group.id, {
      startDate: "2026-10-12", weekCount: 8, timezone: "UTC",
      rows: [{ start: "08:00", end: "08:50" }, { start: "09:00", end: "09:50" }],
    });
    expect(updated).toMatchObject({ startDate: "2026-10-12", weekCount: 8, timezone: "UTC" });

    await setUserSemesterSetting(OWNER, { startDate: "2027-03-02", weekCount: 30 });
    const after = await listGroupsForUser(OWNER);
    const frozen = after.find((item) => item.id === group.id)!;
    expect(frozen.semester.startDate).toBe("2026-10-12");
    expect(frozen.semester.weekCount).toBe(8);
    expect(frozen.semester.timezone).toBe("UTC");
    expect(frozen.semester.schedule.rows).toHaveLength(2);
  });

  it("转让不改时间轴（D1）", async () => {
    const groups = await listGroupsForUser(OWNER);
    const group = groups.find((item) => item.name === "D1 新群")!;
    const [before] = await database.select().from(schema.groups).where(eq(schema.groups.id, group.id));

    await database.insert(schema.groupMembers).values({ groupId: group.id, userId: MEMBER, role: "MEMBER" });
    await transferGroupOwnership(OWNER, group.id, MEMBER);

    const [after] = await database.select().from(schema.groups).where(eq(schema.groups.id, group.id));
    expect(after.ownerId).toBe(MEMBER);
    expect(after.startDate).toBe(before.startDate);
    expect(after.weekCount).toBe(before.weekCount);
    expect(after.timezone).toBe(before.timezone);
    expect(after.scheduleSnapshot).toEqual(before.scheduleSnapshot);
  });

  it("0014 回填：历史群按「群主覆盖 → 学期行」得到时间轴（真实回填 SQL）", async () => {
    const [semester] = await database.select().from(schema.semesters).where(eq(schema.semesters.school, "custom"));
    // 模拟 0014 之前的行：无时间轴列
    await database.insert(schema.groups).values({
      name: "回填验证群", inviteCode: "BACKFILL1", ownerId: MEMBER, semesterId: semester.id,
      startDate: null, weekCount: null, timezone: null, scheduleSnapshot: null,
    });
    await database.insert(schema.customSchedules).values({
      userId: MEMBER, academicYear: "2026–2027", semester: "秋季学期",
      scheduleRows: [{ start: "08:30", end: "09:20" }],
    });

    // 取 0014 文件中最后一段（CTE 回填）原样执行
    const full = await readFile(new URL("../../../drizzle/0014_group_time_axis.sql", import.meta.url), "utf8");
    const backfill = full.slice(full.indexOf("WITH axis AS"));
    await client.exec(backfill);

    const [row] = await database.select().from(schema.groups).where(eq(schema.groups.inviteCode, "BACKFILL1"));
    // 成员没有个人覆盖 → 回落学期行
    expect(row.startDate).toBe("2026-09-07");
    expect(row.weekCount).toBe(16);
    expect(row.timezone).toBe("Asia/Shanghai");
    // custom 学期群回填群主当前自定义行快照
    expect(row.scheduleSnapshot).toEqual({
      scheduleId: "custom",
      rows: [{ start: "08:30", end: "09:20" }],
    });
  });
});
