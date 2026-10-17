import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { consumePersistentAttempt } from "./rate-limit";

const client = new PGlite();
const database = drizzle(client);

beforeAll(async () => {
  const journal = JSON.parse(await readFile(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) {
    await client.exec(await readFile(new URL(`../../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  }
  mocks.getDatabase.mockReturnValue(database);
}, 30_000);

afterAll(async () => client.close());

describe("consumePersistentAttempt（T1.7 持久限流）", () => {
  it("窗口内达到上限后返回 429，不同 key 互不影响", async () => {
    const key = `join-test:${randomUUID()}`;
    const other = `join-test:${randomUUID()}`;
    const options = { max: 3, windowMs: 60_000, message: "太频繁" };

    for (let i = 0; i < 3; i += 1) {
      await expect(consumePersistentAttempt(key, options)).resolves.toBeUndefined();
    }
    await expect(consumePersistentAttempt(key, options)).rejects.toMatchObject({ status: 429 });

    // 另一个 key 不被连带限制
    await expect(consumePersistentAttempt(other, options)).resolves.toBeUndefined();
  });
});
