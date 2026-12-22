import { describe, expect, it } from "vitest";
import * as feedbackRoute from "../../app/api/feedback/route";
import { anonymousClientIdentity, lastHopIp } from "./security/client-ip";

// 回归（OP-08 / OP-09）：反馈统计不再有公开 GET（只走管理密钥的 /api/admin/feedback），
// 匿名限流身份只取 X-Forwarded-For 的最后一跳，客户端伪造的前缀影响不了身份。
function requestWithXff(value: string | null) {
  const headers = new Headers();
  if (value !== null) headers.set("x-forwarded-for", value);
  return new Request("https://openperiod.example.com/api/feedback", { headers });
}

describe("反馈接口的公开面与匿名限流身份（OP-08 / OP-09）", () => {
  it("路由不再导出 GET，POST 仍保留", () => {
    expect((feedbackRoute as unknown as Record<string, unknown>).GET).toBeUndefined();
    expect(typeof feedbackRoute.POST).toBe("function");
  });

  it("XFF 缺失时回落 unknown", () => {
    expect(lastHopIp(requestWithXff(null))).toBe("unknown");
    expect(lastHopIp(requestWithXff(""))).toBe("unknown");
  });

  it("只取最后一跳：伪造前缀改变不了限流身份", () => {
    const real = requestWithXff("203.0.113.9");
    const forged = requestWithXff("1.2.3.4, 5.6.7.8, 203.0.113.9");
    expect(lastHopIp(forged)).toBe("203.0.113.9");
    expect(anonymousClientIdentity(forged)).toBe(anonymousClientIdentity(real));
    // 不同真实客户端仍然是不同的身份
    expect(anonymousClientIdentity(requestWithXff("203.0.113.10")))
      .not.toBe(anonymousClientIdentity(real));
  });
});
