import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { handleTransportRequest } from "../../../proxy";

const productionEnv = { NODE_ENV: "production", AUTH_ORIGIN: "https://example.com", TRUST_PROXY_HEADERS: "1" };

describe("security headers (T1.7)", () => {
  it("生产响应携带 frame-ancestors CSP、XFO 与 Permissions-Policy", () => {
    const response = handleTransportRequest(new NextRequest("https://example.com/login"), productionEnv);
    expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
    expect(response.headers.get("strict-transport-security")).toBe("max-age=31536000");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("重定向与拒绝响应同样带安全头", () => {
    const redirected = handleTransportRequest(new NextRequest("http://example.com/login"), productionEnv);
    expect(redirected.headers.get("x-frame-options")).toBe("DENY");
  });
});
