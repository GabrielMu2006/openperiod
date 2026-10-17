import { describe, expect, it } from "vitest";
import { generateInviteCode, normalizeInviteCode } from "./groups";

describe("group invite codes", () => {
  it("uses a ten-character alphabet without ambiguous characters (T1.7)", () => {
    const code = generateInviteCode(() => 0);
    expect(code).toBe("2222222222");
    expect(code).toHaveLength(10);
    expect(code).not.toMatch(/[01IO]/);
  });

  it("defaults to a cryptographic random source; codes stay in alphabet", () => {
    for (let i = 0; i < 20; i += 1) {
      const code = generateInviteCode();
      expect(code).toHaveLength(10);
      expect(code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]+$/);
    }
  });

  it("normalizes pasted invite codes", () => {
    expect(normalizeInviteCode("  a7fq9k ")).toBe("A7FQ9K");
  });
});
