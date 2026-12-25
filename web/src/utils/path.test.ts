import { loginReturnPath, shopShareUrl } from "@/utils/path.ts";
import { describe, expect, it } from "vitest";

describe("loginReturnPath", () => {
  it("keeps the path, query and fragment of the requested admin page", () => {
    const path = "/admin/account?view=devices#active";
    expect(loginReturnPath(path)).toBe(path);
  });

  it.each([
    null,
    "",
    "https://example.org",
    "//example.org",
    "/\\example.org",
    "/\\example.org:99999",
    "/..//example.org",
  ])("returns to search for an invalid destination %s", (value) =>
    expect(loginReturnPath(value)).toBe("/search"),
  );
});

describe("shopShareUrl", () => {
  it("links to the shop on this origin's search page", () => {
    expect(shopShareUrl("0f8e5d0c-1111-4222-8333-444455556666")).toBe(
      `${location.origin}/search?shop=0f8e5d0c-1111-4222-8333-444455556666`,
    );
  });

  it("encodes the id as one query value", () => {
    expect(shopShareUrl("a/b?c&d")).toBe(
      `${location.origin}/search?shop=a%2Fb%3Fc%26d`,
    );
  });
});
