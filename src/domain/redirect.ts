// 登录回跳（T1.6）：登录/注册/验证码/昵称设置完成后回到来源页。
// 只接受站内已知前缀的路径，防开放重定向；服务端（login 页）与客户端共用。

const ALLOWED_PREFIXES = [
  "/schedule",
  "/import",
  "/settings",
  "/groups",
  "/join",
  "/availability",
  "/welcome",
  "/custom-school",
];

/** 校验并规整 next 参数；不合法时回落 fallback（默认首页） */
export function safeNextPath(value: string | null | undefined, fallback = "/"): string {
  if (!value) return fallback;
  // 只接受单个以 / 开头的站内路径；拒绝协议相对路径、反斜杠与内嵌协议
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("://")) return fallback;
  const path = value.split("?")[0];
  if (path === "/") return fallback;
  if (!ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return fallback;
  return value;
}

/** 生成携带 next 的登录页地址；来源未知或就是首页时退回普通 /login */
export function loginPathFor(next: string | null | undefined): string {
  const safe = safeNextPath(next, "");
  return safe && safe !== "/" ? `/login?next=${encodeURIComponent(safe)}` : "/login";
}
