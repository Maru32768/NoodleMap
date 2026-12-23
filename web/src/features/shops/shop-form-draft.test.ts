import { sanitizeShopTagIds } from "@/features/shops/shop-form-draft.ts";
import { makeTag } from "@/test/fixtures.ts";
import { describe, expect, it } from "vitest";

describe("sanitizeShopTagIds", () => {
  const ramenTag = makeTag({ slug: "shoyu", category: "ramen" });
  const udonTag = makeTag({ slug: "sanuki", category: "udon" });
  const sharedTag = makeTag({ slug: "morning", category: undefined });
  const tags = [ramenTag, udonTag, sharedTag];

  it("deduplicates and drops unknown or incompatible tags once tags are loaded", () => {
    expect(
      sanitizeShopTagIds(
        [ramenTag.id, ramenTag.id, udonTag.id, sharedTag.id, "missing-id"],
        "ramen",
        tags,
      ),
    ).toEqual([ramenTag.id, sharedTag.id]);
  });

  it("deduplicates without dropping unknown tags while tags are unloaded", () => {
    expect(sanitizeShopTagIds(["a", "a", "b"], "ramen", undefined)).toEqual([
      "a",
      "b",
    ]);
  });
});
