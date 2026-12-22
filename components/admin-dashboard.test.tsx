// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { AdminDashboard } from "./admin-dashboard";

const SUBMISSION_ID = "40000000-0000-4000-8000-000000000001";
const NOT_RELEASED = "该学校预设尚未收录上线（代码里找不到这个 id）";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// 模拟管理接口：总览与列表成功；候选操作按参数返回，迁移成功后列表里的候选变为「已收录并迁移」
function mockAdminApi(patch: () => Promise<Response>) {
  let released = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "/api/admin/overview") {
      return json({ generatedAt: "2026-12-01T00:00:00.000Z", accounts: { total: 0, truncated: false, items: [] }, groups: { total: 0, truncated: false, items: [] } });
    }
    if (url === "/api/admin/feedback") return json({ total: 0, unhandled: 0, truncated: false, items: [] });
    if (url === "/api/admin/school-submissions") {
      return json({
        total: 1, pending: 0,
        items: [{
          id: SUBMISSION_ID, schoolName: "测试学校（候选）", scheduleRows: [{ start: "08:00", end: "08:45" }],
          status: released ? "released" : "approved", reviewNote: null,
          createdAt: "2026-12-01T00:00:00.000Z", nickname: "测试账号", email: "admin-ui-test@example.com",
        }],
      });
    }
    if (init?.method === "PATCH" && url === `/api/admin/school-submissions/${SUBMISSION_ID}`) {
      const response = await patch();
      if (response.ok) released = true;
      return response;
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));
}

// 输入管理密钥进入总览，填好预设 id，停在点「完成迁移」之前
async function openApprovedCandidate() {
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<AdminDashboard />);
  fireEvent.change(screen.getByLabelText("管理密钥"), { target: { value: "unit-test-admin-key" } });
  fireEvent.click(screen.getByRole("button", { name: "进入" }));
  const section = await screen.findByRole("region", { name: "学校候选（1）" });
  fireEvent.change(within(section).getByLabelText("预设 id"), { target: { value: "nuc" } });
  const item = within(section).getByText("测试学校（候选）").closest("li")!;
  return { section, item };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AdminDashboard 学校候选操作", () => {
  it("完成迁移被服务器拒绝时，原因显示在该候选的操作按钮下方而不是页首", async () => {
    mockAdminApi(async () => json({ error: NOT_RELEASED }, 400));
    const { item } = await openApprovedCandidate();
    fireEvent.click(within(item).getByRole("button", { name: "完成迁移" }));

    // 「学校候选」在页面最底部：原因必须出现在正在操作的这一条里，否则看起来像点了没反应
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(NOT_RELEASED);
    expect(item.contains(alert)).toBe(true);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    // 候选状态不变，按钮恢复可点，方便修正后重试
    expect(within(item).getByText(/已通过（待收录迁移）/)).toBeTruthy();
    await waitFor(() => expect((within(item).getByRole("button", { name: "完成迁移" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("请求发不出去时同样在按钮下方说明网络错误", async () => {
    mockAdminApi(async () => { throw new TypeError("Failed to fetch"); });
    const { item } = await openApprovedCandidate();
    fireEvent.click(within(item).getByRole("button", { name: "完成迁移" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("网络错误，请检查连接后重试。");
    expect(item.contains(alert)).toBe(true);
  });

  it("迁移成功时刷新列表并提示完成，不留错误提示", async () => {
    const alertMock = vi.fn();
    vi.stubGlobal("alert", alertMock);
    mockAdminApi(async () => json({ released: { presetId: "nuc", semester: { academicYear: "2026–2027", semester: "秋季学期" }, movedCourses: 1 } }));
    const { section, item } = await openApprovedCandidate();
    fireEvent.click(within(item).getByRole("button", { name: "完成迁移" }));

    await waitFor(() => expect(within(section).getByText(/已收录并迁移/)).toBeTruthy());
    expect(alertMock).toHaveBeenCalledWith("迁移完成，已切换到预设「nuc」。");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(section).queryByLabelText("预设 id")).toBeNull();
  });
});
