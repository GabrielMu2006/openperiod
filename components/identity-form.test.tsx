// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => {
  const replace = vi.fn();
  const refresh = vi.fn();
  return { replace, refresh, router: { replace, refresh } };
});
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));

import { IdentityForm } from "./identity-form";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function mockLoginFetch() {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "/api/auth/login") return jsonResponse({ user: { nickname: "测试同学" } });
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

describe("IdentityForm 登录回跳（T1.6）", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    mocks.replace.mockClear();
    mocks.refresh.mockClear();
  });

  it("登录成功后回白名单内的 next（邀请链接 /join/CODE）", async () => {
    mockLoginFetch();
    const user = userEvent.setup();
    render(<IdentityForm initialMode="login" nextPath="/join/ABC123" />);
    await user.type(screen.getByLabelText("邮箱"), "qa-test@example.com");
    await user.type(screen.getByLabelText("密码"), "password123");
    await user.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/join/ABC123"));
  });

  it("缺省回首页；非法 next 安全回落首页而不是外站", async () => {
    mockLoginFetch();
    const user = userEvent.setup();
    render(<IdentityForm initialMode="login" nextPath="https://evil.example.com" />);
    await user.type(screen.getByLabelText("邮箱"), "qa-test@example.com");
    await user.type(screen.getByLabelText("密码"), "password123");
    await user.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/"));
    expect(mocks.replace).not.toHaveBeenCalledWith(expect.stringContaining("evil"));
  });
});
