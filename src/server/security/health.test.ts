import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDatabase: vi.fn() }));
vi.mock("@/src/server/db", () => ({ getDatabase: mocks.getDatabase }));

import { GET } from "@/app/api/health/route";

describe("/api/health（T4.1）", () => {
  it("数据库可用时返回 200 与 postgres 主版本号，不缓存", async () => {
    mocks.getDatabase.mockReturnValue({
      execute: vi.fn().mockResolvedValue({ rows: [{ version: "PostgreSQL 17.2 (Debian ...)" }] }),
    });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json() as { status: string; db: string; postgres: string };
    expect(body).toEqual({ status: "ok", db: "up", postgres: "17.2" });
  });

  it("数据库不可用时返回 503，且不泄露错误细节", async () => {
    mocks.getDatabase.mockReturnValue({
      execute: vi.fn().mockRejectedValue(new Error("ECONNREFUSED secret-host:5432")),
    });
    const response = await GET();
    expect(response.status).toBe(503);
    const body = await response.json() as Record<string, string>;
    expect(body).toEqual({ status: "unhealthy", db: "down" });
    expect(JSON.stringify(body)).not.toContain("secret-host");
  });
});
