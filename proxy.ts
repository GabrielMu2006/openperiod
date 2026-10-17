import { NextResponse, type NextRequest } from "next/server";
import { assessTransport, type TransportEnvironment } from "@/src/server/security/transport";

// T1.7：在生产响应上补齐防点击劫持与权限收口。
// CSP 只 enforce frame-ancestors（无需 unsafe-inline、不影响 Next 内联脚本）；
// script-src 的完整 CSP 需要_nonce 化改造，留待后续单独做。
const securityHeaders = {
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
} as const;

function withSecurityHeaders(response: NextResponse, production: boolean) {
  if (production) for (const [name, value] of Object.entries(securityHeaders)) response.headers.set(name, value);
  return response;
}

export function handleTransportRequest(request: NextRequest, env: TransportEnvironment) {
  const decision = assessTransport(request, env);
  if (decision.action === "redirect") {
    return withSecurityHeaders(NextResponse.redirect(decision.location, decision.status), true);
  }
  if (decision.action === "reject") {
    const response = NextResponse.json({ error: decision.message }, { status: decision.status });
    response.headers.set("Cache-Control", "no-store");
    return withSecurityHeaders(response, env.NODE_ENV === "production");
  }
  return withSecurityHeaders(NextResponse.next(), decision.production);
}

export function proxy(request: NextRequest) {
  return handleTransportRequest(request, process.env);
}

export const config = { matcher: "/:path*" };
