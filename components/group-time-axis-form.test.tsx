// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { GroupTimeAxisForm } from "./group-time-axis-form";

const initial = {
  startDate: "2026-09-07",
  weekCount: 16,
  timezone: "Asia/Shanghai",
  rows: [
    { start: "08:00", end: "08:50" },
    { start: "09:00", end: "09:50" },
  ],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("GroupTimeAxisForm（D1 / T2.4）", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("显示自然周影响预览（非周一开学日）", () => {
    render(<GroupTimeAxisForm groupId="g1" initial={{ ...initial, startDate: "2026-09-02" }} onSaved={() => {}} />);
    expect(screen.getByText(/第 1 周从 8 月 31 日（周一）开始，共 16 周。/)).toBeTruthy();
  });

  it("未修改时保存按钮不可用；取消确认不发起请求", async () => {
    const onSaved = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const confirmMock = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<GroupTimeAxisForm groupId="g1" initial={initial} onSaved={onSaved} />);

    const save = screen.getByRole("button", { name: "保存群组时间轴" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("开学日"), { target: { value: "2026-10-12" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(confirmMock).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("确认后 PUT 群组时间轴并触发刷新；时区固定北京时间不可改", async () => {
    const onSaved = vi.fn();
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe("/api/groups/g1/time-axis");
      expect(init?.method).toBe("PUT");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        startDate: "2026-10-12", weekCount: 8, timezone: "Asia/Shanghai",
      });
      return jsonResponse({ timeAxis: { startDate: "2026-10-12", weekCount: 8, timezone: "Asia/Shanghai" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<GroupTimeAxisForm groupId="g1" initial={initial} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText("开学日"), { target: { value: "2026-10-12" } });
    fireEvent.change(screen.getByLabelText("周数"), { target: { value: "8" } });
    // 时区不再是输入框：界面上只有「北京时间」的静态说明
    expect(screen.queryByLabelText("时区")).toBeNull();
    expect(screen.getByText("北京时间（Asia/Shanghai）")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "保存群组时间轴" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});
