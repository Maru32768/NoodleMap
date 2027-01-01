import { SYSTEM_TAGS } from "@/features/shops/status.ts";
import { NM_COLORS } from "@/theme.ts";
import { describe, expect, it } from "vitest";

type Token = keyof typeof NM_COLORS;
type Mode = "_light" | "_dark";
type Rgba = [number, number, number, number];

function parseColor(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const value = Number.parseInt(hex[1], 16);
    return [value >> 16, (value >> 8) & 0xff, value & 0xff, 1];
  }
  const rgba = /^rgba?\(([^)]+)\)$/.exec(color);
  if (rgba) {
    const [r, g, b, a = 1] = rgba[1].split(",").map(Number);
    return [r, g, b, a];
  }
  throw new Error(`Unsupported color ${color}`);
}

function resolve(color: string, mode: Mode): string {
  return color.startsWith("nm.")
    ? NM_COLORS[color.slice(3) as Token][mode]
    : color;
}

// https://www.w3.org/TR/WCAG21/#dfn-relative-luminance
function luminance([r, g, b]: Rgba) {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

// A translucent foreground is composited over the background first.
function contrastRatio(
  foreground: string,
  background: string,
  mode: Mode = "_light",
) {
  const back = parseColor(resolve(background, mode));
  const [r, g, b, a] = parseColor(resolve(foreground, mode));
  const front: Rgba = [
    r * a + back[0] * (1 - a),
    g * a + back[1] * (1 - a),
    b * a + back[2] * (1 - a),
    1,
  ];
  const [hi, lo] = [luminance(front), luminance(back)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ["nm.bg", "nm.paper", "nm.bgSoft"];
const FIELDS = [...SURFACES, "nm.field"];

// Text needs 4.5:1; icons, handles and input borders need 3:1 (WCAG 2.1 1.4.3, 1.4.11).
// kincha, kinchaSoft, shuSoft and the line tokens are decoration only: pins,
// legend swatches and dividers.
const PAIRS: [foreground: string, background: string, min: number][] = [
  // shuDeep is the red for text on bgSoft, such as the open 絞り込み toggle.
  ...["nm.ink", "nm.inkSoft", "nm.inkMuted", "nm.shuDeep"].flatMap((fg) =>
    FIELDS.map((bg): [string, string, number] => [fg, bg, 4.5]),
  ),
  ...["nm.shu", "nm.kinchaDeep", "nm.matcha", "nm.inkBase"].flatMap((fg) =>
    ["nm.bg", "nm.paper"].map((bg): [string, string, number] => [fg, bg, 4.5]),
  ),
  ...["nm.inkFaint", "nm.shu", "nm.matcha"].flatMap((fg) =>
    FIELDS.map((bg): [string, string, number] => [fg, bg, 3]),
  ),
  ...["nm.onAccent", "nm.paper"].flatMap((fg) =>
    ["nm.shu", "nm.shuDeep", "nm.kinchaDeep", "nm.matcha", "nm.ink"].map(
      (bg): [string, string, number] => [fg, bg, 4.5],
    ),
  ),
  // Selected system tag filters fill with the tag's color.
  ...SYSTEM_TAGS.map((tag): [string, string, number] => [
    "nm.onAccent",
    tag.color,
    4.5,
  ]),
  // Links only sit on paper: the shop's address in its details.
  ["nm.link", "nm.paper", 4.5],
  ["nm.linkHover", "nm.paper", 4.5],
  ["nm.shu", "nm.shuTint", 4.5],
  ["nm.matchaDeep", "nm.matchaTint", 4.5],
  // Tooltips print bg on ink in dark mode (fg.inverted on bg.inverted).
  ["nm.bg", "nm.ink", 4.5],
  // System tag chips print their label in the tag's color.
  ...SYSTEM_TAGS.filter((tag) => tag.showOnShop).flatMap((tag) =>
    ["nm.bg", "nm.paper"].map((bg): [string, string, number] => [
      tag.color,
      bg,
      4.5,
    ]),
  ),
];

describe.each(["_light", "_dark"] as const)(
  "theme color tokens in %s",
  (mode) => {
    it.each(PAIRS)("%s on %s reaches %s:1", (foreground, background, min) => {
      expect(
        contrastRatio(foreground, background, mode),
      ).toBeGreaterThanOrEqual(min);
    });
  },
);

describe("contrastRatio", () => {
  it("measures known WCAG ratios", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("rgba(0, 0, 0, 0)", "#ffffff")).toBeCloseTo(1, 5);
  });
});
