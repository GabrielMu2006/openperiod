import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/src/server/db/schema";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { adminKeyMatches, rejectUnlessAdmin } from "../admin";
import { anonymousClientIdentity } from "../security/client-ip";

const client = new PGlite();
const database = drizzle(client, { schema });

// 回归（OP-05）：错误管理密钥一律 401；同一来源的失败计入持久限流（auth_rate_limits），
// 超限后 429；正确密钥不消耗额度、不因限流被拒。
const ORIGINAL_KEY = process.env.ADMIN_KEY;

function requestWithKey(key: string | null, ip = "203.0.113.10") {
  const headers = new Headers();
  if (key !== null) headers.set("x-admin-key", key);
  headers.set("x-forwarded-for", ip);
  return new Request("https://openperiod.example.com/api/admin/overview", { headers });
}

beforeAll(async () => {
  const journal = JSON.parse(await readFile(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) {
    await client.exec(await readFile(new URL(`../../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  }
  mocks.getDatabase.mockReturnValue(database);
  process.env.ADMIN_KEY = "unit-test-admin-key";
}, 30_000);

afterAll(async () => {
  process.env.ADMIN_KEY = ORIGINAL_KEY;
  await client.close();
});

describe("管理密钥鉴权与持久限流（OP-05）", () => {
  it("adminKeyMatches：定长比较，未配置密钥时一律拒绝", () => {
    expect(adminKeyMatches("unit-test-admin-key", "unit-test-admin-key")).toBe(true);
    expect(adminKeyMatches("wrong", "unit-test-admin-key")).toBe(false);
    expect(adminKeyMatches("wrong-but-same-length!", "unit-test-admin-key")).toBe(false);
    expect(adminKeyMatches("unit-test-admin-key", undefined)).toBe(false);
    expect(adminKeyMatches("unit-test-admin-key", "")).toBe(false);
  });

  it("正确密钥返回 null（放行），错误或缺失密钥返回 401", async () => {
    expect(await rejectUnlessAdmin(requestWithKey("unit-test-admin-key", "198.51.100.1"))).toBeNull();
    const wrong = await rejectUnlessAdmin(requestWithKey("nope", "198.51.100.1"));
    expect(wrong?.status).toBe(401);
    const missing = await rejectUnlessAdmin(requestWithKey(null, "198.51.100.2"));
    expect(missing?.status).toBe(401);
  });

  it("同一来源连续失败 10 次后返回 429，正确密钥不受限流影响", async () => {
    const ip = "192.0.2.77";
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const denied = await rejectUnlessAdmin(requestWithKey(`guess-${attempt}`, ip));
      expect(denied?.status).toBe(401);
    }
    const limited = await rejectUnlessAdmin(requestWithKey("guess-again", ip));
    expect(limited?.status).toBe(429);
    // 限流只约束失败尝试：正确密钥始终放行
    expect(await rejectUnlessAdmin(requestWithKey("unit-test-admin-key", ip))).toBeNull();
    // 其他来源的失败额度互不影响
    const otherIp = await rejectUnlessAdmin(requestWithKey("guess", "192.0.2.78"));
    expect(otherIp?.status).toBe(401);
  }, 20_000);

  it("限流计数落在数据库里（重启/多实例不清零）", async () => {
    const identity = anonymousClientIdentity(requestWithKey("x", "192.0.2.77"));
    const rows = await database
      .select({ key: schema.authRateLimits.key, count: schema.authRateLimits.count })
      .from(schema.authRateLimits)
      .where(eq(schema.authRateLimits.key, `admin:key:${identity}`));
    expect(rows[0]?.count).toBe(10);
  });
});
