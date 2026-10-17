import { describe, expect, it } from "vitest";
import { loginPathFor, safeNextPath } from "./redirect";

describe("safeNextPath（T1.6 登录回跳白名单）", () => {
  it("放行站内白名单路径，保留查询串", () => {
    expect(safeNextPath("/join/ABC123")).toBe("/join/ABC123");
    expect(safeNextPath("/import")).toBe("/import");
    expect(safeNextPath("/settings")).toBe("/settings");
    expect(safeNextPath("/groups")).toBe("/groups");
    expect(safeNextPath("/schedule?week=3")).toBe("/schedule?week=3");
    expect(safeNextPath("/custom-school?return=%2Fimport")).toBe("/custom-school?return=%2Fimport");
    expect(safeNextPath("/groups/new")).toBe("/groups/new");
  });

  it("拒绝站外与可疑目标，回落首页", () => {
    expect(safeNextPath("https://evil.example.com")).toBe("/");
    expect(safeNextPath("//evil.example.com")).toBe("/");
    expect(safeNextPath("/\\evil.example.com")).toBe("/");
    expect(safeNextPath("javascript:alert(1)")).toBe("/");
    expect(safeNextPath("/unknown/page")).toBe("/");
    expect(safeNextPath("")).toBe("/");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("/")).toBe("/");
  });

  it("支持自定义 fallback", () => {
    expect(safeNextPath("https://evil.example.com", "/schedule")).toBe("/schedule");
  });

  it("loginPathFor 拼接编码后的 next；无有效来源时为普通 /login", () => {
    expect(loginPathFor("/join/ABC123")).toBe("/login?next=%2Fjoin%2FABC123");
    expect(loginPathFor("/schedule?week=3")).toBe("/login?next=%2Fschedule%3Fweek%3D3");
    expect(loginPathFor("/")).toBe("/login");
    expect(loginPathFor("https://evil.example.com")).toBe("/login");
  });
});
