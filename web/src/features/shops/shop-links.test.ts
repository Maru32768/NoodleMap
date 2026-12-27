import {
  displayableShopLinks,
  findShopLinkProblem,
  inferShopLinkType,
  isHttpUrl,
  savableShopLinks,
  type ShopLink,
  shopLinkText,
  withLinkUrl,
} from "@/features/shops/shop-links.ts";
import { describe, expect, it } from "vitest";

describe("isHttpUrl", () => {
  it.each([
    "https://a.example",
    "HTTP://A.EXAMPLE/",
    "https://らーめん.jp/",
    "https://my_shop.example/",
    "https://a.example:8080/x",
    "https://a.example/a|b%zz c#a#b",
    "https://a.example/ラーメン",
    "https://らーめん.jp:8443/昼 の 献立?店=@shop#先頭",
    "https://192.0.2.9.:8443/%41",
    "https://１９２。０。２。９/",
  ])("accepts %s", (url) => {
    expect(isHttpUrl(url)).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,hi",
    "ftp://a.example/",
    "a.example",
    "https://",
    "https://user@a.example/",
    "https://user:pass@a.example/",
    "https://a.example:0/",
    "https://a.example:65536/",
    "https://a b.example/",
    "https://a.example:+80/",
    "https://shop.123/",
    "https://1.2.3.256/",
    "https://a%41.example/",
    "https://192.0.2.011/",
    "https://192.00.2.1./",
    "https://1.2.3/",
    "https://0xc0.0.2.1/",
    "https:menu",
    "https:/shop.example/",
    "https:///shop.example/",
    "https://@shop.example/",
    "https://shop.example\\menu",
    "https://sh\top.example/",
    "https://shop.example/メ\nニュー",
    "https://shop.example/メ\u007fニュー",
  ])("rejects %s", (url) => {
    expect(isHttpUrl(url)).toBe(false);
  });

  it("accepts every decimal IPv4 octet but never interprets a leading zero or hex prefix", () => {
    for (let octet = 0; octet < 256; octet++) {
      expect(isHttpUrl(`https://192.0.2.${octet}:8443/献立`)).toBe(true);
      expect(isHttpUrl(`https://192.0.2.0${octet}/`)).toBe(false);
      expect(isHttpUrl(`https://192.0.2.0x${octet.toString(16)}/`)).toBe(false);
    }
  });
});

describe("inferShopLinkType", () => {
  it.each([
    ["https://x.com/menya", "twitter"],
    ["https://twitter.com/menya", "twitter"],
    ["https://mobile.twitter.com/menya", "twitter"],
    ["https://www.instagram.com/menya/", "instagram"],
    ["https://instagram.com/menya", "instagram"],
    ["https://www.facebook.com/menya", "facebook"],
    ["https://m.facebook.com/menya", "facebook"],
    ["https://fb.com/menya", "facebook"],
    ["https://tabelog.com/tokyo/A1304/A130401/13000000/", "tabelog"],
    ["https://www.tablecheck.com/ja/shops/menya/reserve", "reservation"],
    ["https://airwait.jp/WCSP/storeDetail?storeNo=1", "reservation"],
    ["  HTTPS://X.COM/menya  ", "twitter"],
    ["https://menya.example/", "other"],
    ["https://notx.com/", "other"],
    ["https://x.com.evil.example/", "other"],
    ["x.com/menya", "other"],
    ["javascript:alert(1)", "other"],
    ["", "other"],
  ] as const)("%s -> %s", (url, type) => {
    expect(inferShopLinkType(url)).toBe(type);
  });
});

describe("withLinkUrl", () => {
  it("follows the URL while the type matches what the URL implied", () => {
    const typed = withLinkUrl({ type: "other", url: "" }, "https://x.com/a");
    expect(typed).toEqual({ type: "twitter", url: "https://x.com/a" });
    expect(withLinkUrl(typed, "https://a.example/")).toEqual({
      type: "other",
      url: "https://a.example/",
    });
  });

  it("keeps a type the admin picked", () => {
    expect(
      withLinkUrl(
        { type: "official", url: "https://a.example/" },
        "https://x.com/a",
      ),
    ).toEqual({ type: "official", url: "https://x.com/a" });
  });
});

describe("shopLinkText", () => {
  it("prefers the label, then the type name", () => {
    expect(
      shopLinkText({ type: "twitter", label: "本店", url: "https://x.com/a" }),
    ).toBe("本店");
    expect(shopLinkText({ type: "twitter", url: "https://x.com/a" })).toBe(
      "Twitter",
    );
    expect(shopLinkText({ type: "official", url: "https://a.example/" })).toBe(
      "公式サイト",
    );
    expect(shopLinkText({ type: "tabelog", label: "", url: "https://t" })).toBe(
      "食べログ",
    );
    // A type added by a newer server than this build.
    expect(
      shopLinkText({ type: "tiktok", url: "https://t" } as unknown as ShopLink),
    ).toBe("その他");
  });
});

describe("displayableShopLinks", () => {
  it("keeps only http(s) URLs and tolerates a missing list", () => {
    const ok = { type: "other", url: "http://a.example/" } as const;
    const secure = { type: "official", url: "https://b.example/" } as const;
    expect(
      displayableShopLinks([
        ok,
        { type: "other", url: "javascript:alert(1)" },
        { type: "other", url: "data:text/html,hi" },
        { type: "other", url: "not a url" },
        { type: "other", url: "https:menu" },
        secure,
      ]),
    ).toEqual([ok, secure]);
    expect(displayableShopLinks(undefined)).toEqual([]);
  });
});

describe("findShopLinkProblem", () => {
  const ok = { type: "other", url: "https://a.example/" } as const;

  it("counts supplementary characters once in a link URL and label", () => {
    const url = ok.url + "𠮷".repeat(2048 - ok.url.length);
    const label = "🍜".repeat(100);
    expect(findShopLinkProblem([{ ...ok, url, label }])).toBeNull();
    expect(findShopLinkProblem([{ ...ok, url: url + "麺", label }])).toEqual({
      kind: "url_too_long",
      row: 1,
    });
    expect(findShopLinkProblem([{ ...ok, url, label: label + "麺" }])).toEqual({
      kind: "label_too_long",
      row: 1,
    });
  });

  it("accepts valid rows and ignores rows without URL and label", () => {
    expect(
      findShopLinkProblem([ok, { type: "twitter", url: " " }, ok]),
    ).toBeNull();
    expect(
      findShopLinkProblem([
        ok,
        { ...ok, url: "https://a.example/" + "a".repeat(2030) },
        { ...ok, label: "あ".repeat(100) },
      ]),
    ).toBeNull();
  });

  it.each([
    [{ ...ok, url: "", label: "公式" }, "missing_url"],
    [{ ...ok, url: "javascript:alert(1)" }, "invalid_url"],
    [{ ...ok, url: "a.example" }, "invalid_url"],
    [{ ...ok, url: "https:menu" }, "invalid_url"],
    [{ ...ok, url: "https://a.example/" + "a".repeat(2031) }, "url_too_long"],
    [{ ...ok, label: "あ".repeat(101) }, "label_too_long"],
  ] as const)("reports %o as %s with its row", (row, kind) => {
    expect(findShopLinkProblem([ok, row])).toEqual({ kind, row: 2 });
  });

  it("reports more than the maximum number of links", () => {
    expect(findShopLinkProblem(Array(10).fill(ok))).toBeNull();
    expect(findShopLinkProblem(Array(11).fill(ok))).toEqual({
      kind: "too_many",
    });
  });
});

describe("savableShopLinks", () => {
  it("drops rows without a URL and editor-only fields", () => {
    expect(
      savableShopLinks([
        { type: "twitter", url: "https://x.com/a", rowId: 3 } as never,
        { type: "other", url: " " },
      ]),
    ).toEqual([{ type: "twitter", url: "https://x.com/a" }]);
  });
});
