import { sql } from "drizzle-orm";
import { getDatabase } from "@/src/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 健康检查（T4.1）：只暴露应用与数据库的存活状态和 postgres 主版本号，
// 不泄露连接串、用户量或任何业务数据；结果不缓存，供 uptime 探测使用。
export async function GET() {
  try {
    // drizzle（postgres-js）的 execute 直接返回行数组
    const rows = await getDatabase().execute(sql`select version() as version`);
    const version: string = (rows[0] as { version?: string } | undefined)?.version ?? "";
    return Response.json(
      { status: "ok", db: "up", postgres: version.split(" ")[1] ?? "unknown" },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return Response.json(
      { status: "unhealthy", db: "down" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
