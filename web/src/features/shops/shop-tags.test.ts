import { makeTag } from "@/test/fixtures.ts";
import { expect, it } from "vitest";
import { tagFitsCategory } from "./shop-tags.ts";

it.each(["ramen", "udon"] as const)(
  "accepts unrestricted and unknown tags for %s",
  (category) => {
    expect(tagFitsCategory(makeTag(), category)).toBe(true);
    expect(tagFitsCategory(undefined, category)).toBe(true);
  },
);

it("restricts a tagged category without dropping the choice", () => {
  const tag = makeTag({ category: "udon" });
  expect(tagFitsCategory(tag, "udon")).toBe(true);
  expect(tagFitsCategory(tag, "ramen")).toBe(false);
  expect(tagFitsCategory(tag, "udon")).toBe(true);
});
