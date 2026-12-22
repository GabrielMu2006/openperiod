import { createHash } from "node:crypto";

// 匿名请求的限流身份：只取 X-Forwarded-For 的最后一跳。
// 生产拓扑是 Caddy（公网 80/443）→ 127.0.0.1:3000，应用端口不对公网开放；
// Caddy 会把真实客户端地址写入 XFF 的最后一跳（不信任的客户端值会被覆盖，
// 可信代理链则追加在末尾），客户端伪造的前缀改不了最后一跳。
// 本地开发没有反代时该头通常缺失，回落 "unknown"，所有匿名请求共享一个限流桶。
export function lastHopIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (!forwarded) return "unknown";
  const last = forwarded.split(",").pop()?.trim();
  return last || "unknown";
}

export function anonymousClientIdentity(request: Request): string {
  return createHash("sha256").update(lastHopIp(request)).digest("hex").slice(0, 32);
}
