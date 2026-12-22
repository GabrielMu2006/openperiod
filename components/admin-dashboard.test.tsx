// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

// 组件测试只关心「有唯一对应」和「没有对应」两种结果；
// 按学校名称匹配的规则本身在 src/config/school-schedules.test.ts 里测
const { autoPreset } = vi.hoisted(() => ({
  autoPreset: { id: "nuc", school: "中北大学", kind: "period", rows: [{ period: 1, start: "08:00", end: "08:45" }] },
}));
vi.mock("@/src/config/school-schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/config/school-schedules")>()),
  findPresetBySchoolName: (schoolName: string) => (schoolName.trim() === autoPreset.school ? autoPreset : null),
}));

import { AdminDashboard } from "./admin-dashboard";

const SUBMISSION_ID = "40000000-0000-4000-8000-000000000001";
const NOT_RELEASED = "该学校预设尚未收录上线（代码里找不到这个 id）";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// 模拟管理接口：总览与列表成功；候选操作按参数返回，迁移成功后列表里的候选变为「已收录并迁移」。
// patchBodies 记录每次候选操作的请求体。
const patchBodies: string[] = [];

function mockAdminApi(patch: () => Promise<Response>, schoolName = "测试学校（候选）") {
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
          id: SUBMISSION_ID, schoolName, scheduleRows: [{ start: "08:00", end: "08:45" }],
          status: released ? "released" : "approved", reviewNote: null,
          createdAt: "2026-12-01T00:00:00.000Z", nickname: "测试账号", email: "admin-ui-test@example.com",
        }],
      });
    }
    if (init?.method === "PATCH" && url === `/api/admin/school-submissions/${SUBMISSION_ID}`) {
      patchBodies.push(String(init.body));
      const response = await patch();
      if (response.ok) released = true;
      return response;
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));
}

// 输入管理密钥进入总览，停在操作已通过候选之前
async function openApprovedCandidate(schoolName = "测试学校（候选）") {
  const confirmMock = vi.fn(() => true);
  vi.stubGlobal("confirm", confirmMock);
  render(<AdminDashboard />);
  fireEvent.change(screen.getByLabelText("管理密钥"), { target: { value: "unit-test-admin-key" } });
  fireEvent.click(screen.getByRole("button", { name: "进入" }));
  const section = await screen.findByRole("region", { name: "学校候选（1）" });
  const item = within(section).getByText(schoolName).closest("li")!;
  return { section, item, confirmMock };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  patchBodies.length = 0;
});

describe("AdminDashboard 学校候选操作", () => {
  it("学校名称能唯一对应预设时不出现预设 id 输入框，直接完成迁移", async () => {
    mockAdminApi(async () => json({ released: { presetId: autoPreset.id } }), autoPreset.school);
    const { section, confirmMock } = await openApprovedCandidate(autoPreset.school);

    expect(within(section).queryByLabelText("预设 id")).toBeNull();
    expect(within(section).getByText(`已对应预设「${autoPreset.school}」（${autoPreset.id}）`)).toBeTruthy();
    const button = within(section).getByRole("button", { name: "完成迁移" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    await waitFor(() => expect(within(section).getByText(/已收录并迁移/)).toBeTruthy());
    expect(patchBodies).toEqual([JSON.stringify({ action: "release", presetId: autoPreset.id })]);
    // 确认框里写学校名，而不只是一个 id
    expect(confirmMock).toHaveBeenCalledWith(expect.stringContaining(`「${autoPreset.school}（${autoPreset.id}）」`));
  });

  it("学校名称对不上预设时仍需手填 id", async () => {
    mockAdminApi(async () => json({ released: { presetId: "lzxk" } }));
    const { section, item } = await openApprovedCandidate();

    const input = within(section).getByLabelText("预设 id") as HTMLInputElement;
    const button = within(item).getByRole("button", { name: "完成迁移" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "lzxk" } });
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    await waitFor(() => expect(patchBodies).toEqual([JSON.stringify({ action: "release", presetId: "lzxk" })]));
  });

  it("完成迁移被服务器拒绝时，原因显示在该候选的操作按钮下方而不是页首", async () => {
    mockAdminApi(async () => json({ error: NOT_RELEASED }, 400));
    const { item } = await openApprovedCandidate();
    fireEvent.change(within(item).getByLabelText("预设 id"), { target: { value: "nuc" } });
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
    fireEvent.change(within(item).getByLabelText("预设 id"), { target: { value: "nuc" } });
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
    fireEvent.change(within(item).getByLabelText("预设 id"), { target: { value: "nuc" } });
    fireEvent.click(within(item).getByRole("button", { name: "完成迁移" }));

    await waitFor(() => expect(within(section).getByText(/已收录并迁移/)).toBeTruthy());
    expect(alertMock).toHaveBeenCalledWith("迁移完成，已切换到预设「nuc」。");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(section).queryByLabelText("预设 id")).toBeNull();
  });
});
