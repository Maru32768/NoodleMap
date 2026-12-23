import type { CategorySlug } from "@/features/categories/categories.ts";
import type { Tag } from "./api/use-shops.ts";

export function tagFitsCategory(tag: Tag | undefined, category: CategorySlug) {
  return !tag?.category || tag.category === category;
}
