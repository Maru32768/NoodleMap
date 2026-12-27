import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";

const PAGE = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><title>Maru's Noodle Map</title><meta name="description" content="site"><meta property="og:title" content="site"><meta property="og:image" content="/pwa-512.png"><meta name="twitter:card" content="summary"><link rel="canonical" href="/search"><link rel="icon" href="/favicon.png"></head><body><div id="root"></div></body></html>`;
const META = readFileSync(new URL("../server/src/test/resources/og/shop-meta.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const MEAL_META = readFileSync(new URL("../server/src/test/resources/og/meal-meta.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const LAST_MODIFIED = "Thu, 17 Dec 2026 00:00:00 GMT";
const ID = "0f8e5d0c-1111-4222-8333-444455556666";
const SEARCH = `/search?shop=${ID}`;

let originStatus;
let originType;
let originPage;
let originHeaders;
let backend;
let backendCalls;
beforeEach(() => {
  originStatus = 200;
  originType = "text/html";
  originPage = PAGE;
  originHeaders = {};
  backend = (url) => new Response(url.pathname.includes("/meal-records/") ? MEAL_META : META, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
  backendCalls = [];
});

const mf = new Miniflare({
  modules: true,
  // Miniflare's legacy URL parser rejects malformed percent escapes before dispatch to the Worker.
  compatibilityDate: "2026-08-06",
  scriptPath: fileURLToPath(new URL("./og-worker.js", import.meta.url)),
  bindings: { BACKEND_ORIGIN: "https://backend.test" },
  outboundService(request) {
    const url = new URL(request.url);
    if (url.host !== "backend.test") {
      if (request.headers.get("if-none-match") === '"abc"' || request.headers.get("if-modified-since") === LAST_MODIFIED) {
        return new Response(null, { status: 304 });
      }
      return new Response(request.method === "HEAD" ? null : originPage, {
        status: originStatus,
        headers: { "content-type": originType, ...originHeaders, etag: '"abc"', "last-modified": LAST_MODIFIED },
      });
    }
    backendCalls.push(url.pathname + url.search);
    return backend(url);
  },
});
after(() => mf.dispose());

const get = async (path) => (await mf.dispatchFetch(`https://noodle.example${path}`)).text();

test("a shop's search page carries that shop's tags instead of the site's", async () => {
  const html = await get("/search?shop=0f8e5d0c-1111-4222-8333-444455556666&context=x");

  assert.deepEqual(backendCalls, ["/api/v1/og/shops/0f8e5d0c-1111-4222-8333-444455556666"]);
  assert.ok(html.includes(META), html);
  assert.equal(html.split(META).length, 2);
  assert.ok(html.includes(`${META}</head>`));
  assert.equal(html.match(/<link rel="canonical"/g)?.length, 1);
  assert.equal(html.match(/<title>/g)?.length, 1);
  assert.ok(html.includes("&lt;葵&gt; &quot;塩&amp;醤油&quot; &#x27;"));
  assert.ok(!html.includes("&amp;lt;"));
  for (const site of ["Maru's Noodle Map", 'content="site"', "/pwa-512.png", 'content="summary"']) {
    assert.ok(!html.includes(site), `${site} left in ${html}`);
  }
  assert.ok(html.includes('<meta charset="UTF-8">'));
  assert.ok(html.includes('<link rel="icon" href="/favicon.png">'));
  assert.ok(html.includes('<div id="root"></div>'));
});

test("pages without a shop pass through without asking the backend", async () => {
  for (const path of ["/search", "/search?shop=", `/search?shop=&shop=${ID}`, `/admin?shop=${ID}`, `/search/extra?shop=${ID}`]) {
    assert.equal(await get(path), PAGE, path);
  }
  assert.deepEqual(backendCalls, []);
});

test("noncanonical or malformed IDs preserve validators without a metadata lookup", async () => {
  const invalid = [
    "x", "1-2-3-4-5", ID.slice(1), ID.replaceAll("-", ""), ID.replace("f", "g"),
    `${ID}%00`, `${ID}%0a`, `%20${ID}`, `${ID}%2Fextra`, `${ID}%23x`, `${ID}%3fx`,
    "%", "%E0%A4", "%252F", "%2F", "%5C", "a".repeat(2048),
  ];
  for (const value of invalid) {
    for (const path of [`/search?shop=${value}&shop=${ID}`, `/meal-records/${value}`]) {
      const res = await mf.dispatchFetch(`https://noodle.example${path}`, {
        headers: { "if-none-match": '"abc"' },
      });
      assert.equal(res.status, 304, path);
    }
  }
  assert.deepEqual(backendCalls, []);
});

test("IDs are decoded once, normalized to lowercase, and use the first search parameter", async () => {
  const encoded = ID.toUpperCase().replace("0", "%30");
  assert.ok((await get(`/search?shop=${encoded}&shop=other`)).includes(META));
  assert.ok((await get(`/meal-records/${encoded}?debug=true`)).includes(MEAL_META));
  assert.deepEqual(backendCalls, [`/api/v1/og/shops/${ID}`, `/api/v1/og/meal-records/${ID}`]);
});

test("both routes decode every UUID position once and preserve the original page for a broken ID", async () => {
  const raw = ID.toUpperCase();
  for (let i = 0; i < raw.length; i++) {
    const at = (value) => raw.slice(0, i) + value + raw.slice(i + 1);
    const encoded = "%" + raw.charCodeAt(i).toString(16);
    const broken = at(raw[i] === "-" ? "0" : "g");
    for (const [prefix, meta, kind] of [
      ["/search?shop=", META, "shops"],
      ["/meal-records/", MEAL_META, "meal-records"],
    ]) {
      const before = backendCalls.length;
      assert.ok((await get(prefix + at(encoded))).includes(meta));
      assert.equal(await get(prefix + broken), PAGE);
      assert.equal(await get(prefix + at("%25" + encoded.slice(1))), PAGE);
      assert.deepEqual(backendCalls.slice(before), [`/api/v1/og/${kind}/${ID}`]);
    }
  }
});

test("trailing slashes on shared links resolve to the canonical shop and meal", async () => {
  for (const tail of ["/", "//"]) {
    assert.ok((await get(`/search${tail}?shop=${ID.toUpperCase()}`)).includes(META));
    assert.ok((await get(`/meal-records/${ID}${tail}?from=shop`)).includes(MEAL_META));
    assert.equal(await get(`/search${tail}extra?shop=${ID}`), PAGE);
    assert.equal(await get(`/meal-records/${ID}%2F${tail}`), PAGE);
  }
  const pair = [`/api/v1/og/shops/${ID}`, `/api/v1/og/meal-records/${ID}`];
  assert.deepEqual(backendCalls, [...pair, ...pair]);
});

test("HEAD and POST keep origin validators and never ask for shop metadata", async () => {
  for (const method of ["HEAD", "POST"]) {
    const res = await mf.dispatchFetch(`https://noodle.example${SEARCH}`, { method });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("etag"), '"abc"');
    assert.equal(res.headers.get("last-modified"), LAST_MODIFIED);
    assert.equal(await res.text(), method === "HEAD" ? "" : PAGE);
  }
  assert.deepEqual(backendCalls, []);
});

test("non-shop requests preserve conditional headers", async () => {
  const res = await mf.dispatchFetch("https://noodle.example/search", {
    headers: { "if-modified-since": LAST_MODIFIED },
  });
  assert.equal(res.status, 304);
  assert.deepEqual(backendCalls, []);
});

test("an origin error preserves its page, status and validators", async () => {
  originStatus = 503;
  const res = await mf.dispatchFetch(`https://noodle.example${SEARCH}`);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("etag"), '"abc"');
  assert.equal(res.headers.get("last-modified"), LAST_MODIFIED);
  assert.equal(await res.text(), PAGE);
});

test("only complete HTML pages can be rewritten, and body titles are preserved", async () => {
  for (const [status, type] of [[206, "text/html"], [200, "text/plain"], [200, "application/json"]]) {
    originStatus = status;
    originType = type;
    const res = await mf.dispatchFetch(`https://noodle.example${SEARCH}`);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("etag"), '"abc"');
    assert.equal(await res.text(), PAGE);
  }
  originType = "Text/HTML; charset=utf-8";
  originPage = PAGE.replace("<body>", "<body><svg><title>map marker</title></svg>");
  const html = await get(SEARCH);
  assert.ok(html.includes(META));
  assert.ok(html.includes("<svg><title>map marker</title></svg>"));
});

test("metadata and the page must agree on UTF-8 before they are combined", async () => {
  const utf8 = 'Text/Html; Charset = "UTF-8"';
  const reply = (type) => () => new Response(META, { headers: { "content-type": type } });
  for (const type of ["text/html;charset=shift_jis", "text/html; charset=utf-8; charset=iso-8859-1"]) {
    originType = type;
    backend = reply(utf8);
    assert.equal(await get(SEARCH), PAGE);
    originType = utf8;
    backend = reply(type);
    assert.equal(await get(SEARCH), PAGE);
  }
  backend = reply("text/html; charset=utf8");
  assert.ok((await get(SEARCH)).includes(META));
});

test("unexpected metadata status, encoding, markup or URLs leave the original response untouched", async () => {
  const html = (text, status = 200) =>
    new Response(text, { status, headers: { "content-type": "text/html; charset=UTF-8" } });
  const replies = [
    () => html(null, 204),
    () => html(META, 206),
    () => new Response(META, { headers: { "content-type": "text/plain" } }),
    () => Response.redirect("https://backend.test/wrong-id"),
    () => html(""),
    () => html(PAGE),
    () => html(MEAL_META),
    () => html(META.slice(0, -10)),
    () => html(META.replaceAll("麺屋", "x".repeat(40000))),
    () => html(META + "<div>unexpected</div>"),
    () => html(META + '<meta name="description" content="duplicate">'),
    () => html(META.replaceAll("麺屋", '麺屋" data-other="raw')),
    () => html(META.replaceAll("麺屋", "麺屋</title>")),
    () => html(META.replaceAll("https://noodle.example", "https://other.example")),
    () => html(META.replaceAll(ID, ID.toUpperCase())),
    () => html(META.replace(".png", ".png?another")),
    () => html(META.replace('rel="canonical"', 'rel="alternate"')),
    () => html(new Uint8Array([0xff, ...new TextEncoder().encode(META)])),
  ];
  for (const [index, reply] of replies.entries()) {
    backend = reply;
    const res = await mf.dispatchFetch(`https://noodle.example${SEARCH}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("etag"), '"abc"', `case ${index}`);
    assert.equal(res.headers.get("last-modified"), LAST_MODIFIED);
    assert.equal(await res.text(), PAGE, `case ${index}`);
  }
  assert.equal(backendCalls.length, replies.length);
});

test("escaped multilingual content survives arbitrary UTF-8 stream boundaries", async () => {
  const expected = META.replaceAll("麺屋", "麺屋🍜\n&copy;").replaceAll("\n", "\r\n");
  const data = new TextEncoder().encode(expected);
  backend = () => new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < data.length; i += 7) controller.enqueue(data.slice(i, i + 7));
      controller.close();
    },
  }), { headers: { "content-type": "text/html" } });
  assert.ok((await get(SEARCH)).includes(expected));
});

test("previews obey the UTF-8 byte limit without changing the app shell or its icons", async () => {
  originPage = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  const encoded = Array.from(ID.toUpperCase(), (char) => "%" + char.charCodeAt(0).toString(16)).join("");
  for (const [path, meta] of [
    [`/search?name=麺&sh%6Fp=${encoded}&shop=ignored`, META],
    [`/meal-records/${encoded}/?utm_content=🍜`, MEAL_META],
  ]) {
    for (const size of [65535, 65536, 65537]) {
      const bytes = new TextEncoder().encode(meta + " ".repeat(size - Buffer.byteLength(meta)));
      backend = () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.slice(0, -1));
          controller.enqueue(bytes.slice(-1));
          controller.close();
        },
      }), { headers: { "content-type": "text/html" } });
      const res = await mf.dispatchFetch(`https://noodle.example${path}`);
      const page = await res.text();
      if (size > 65536) {
        assert.equal(page, originPage);
        assert.equal(res.headers.get("etag"), '"abc"');
        continue;
      }
      assert.ok(page.includes(meta));
      assert.equal(page.match(/<title>/g)?.length, 1);
      assert.equal(page.match(/property="og:image"/g)?.length, 1);
      assert.equal(page.match(/name="description"/g)?.length, 1);
      assert.ok(page.includes('rel="apple-touch-icon"'));
      assert.ok(page.includes('rel="manifest"'));
      assert.equal(page.slice(page.indexOf("<body>")), originPage.slice(originPage.indexOf("<body>")));
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
  }
});

test("an unknown shop or a failing backend leaves the page as it is", async () => {
  for (const reply of [
    () => new Response("{}", { status: 404 }),
    () => new Response("boom", { status: 500 }),
    () => Promise.reject(new Error("down")),
  ]) {
    backend = reply;
    assert.equal(await get(SEARCH), PAGE);
  }
  assert.equal(backendCalls.length, 3);
});

test("a backend slower than the timeout leaves the page as it is", async () => {
  backend = () => new Promise(() => {});
  const started = Date.now();
  assert.equal(await get(SEARCH), PAGE);
  assert.equal(backendCalls.length, 1);
  assert.ok(Date.now() - started < 5000);
});

test("a metadata body that stalls after the headers also leaves the page intact", async () => {
  let timer;
  backend = () => new Response(new ReadableStream({
    start(controller) {
      const bytes = new TextEncoder().encode(META);
      controller.enqueue(bytes.slice(0, 10));
      timer = setTimeout(() => {
        controller.enqueue(bytes.slice(10));
        controller.close();
      }, 3500);
    },
    cancel() { clearTimeout(timer); },
  }), { headers: { "content-type": "text/html" } });
  try {
    assert.equal(await get(SEARCH), PAGE);
    assert.equal(backendCalls.length, 1);
  } finally {
    clearTimeout(timer);
  }
});

test("a rewritten page cannot reuse the static file's digests or cache lifetime", async () => {
  const obsolete = {
    "content-digest": "index",
    "repr-digest": "index",
    "content-md5": "index",
    digest: "index",
    "accept-ranges": "bytes",
    age: "900",
    expires: LAST_MODIFIED,
    "cdn-cache-control": "max-age=3600",
    "cloudflare-cdn-cache-control": "max-age=3600",
  };
  const csp = "frame-ancestors 'none'";
  originHeaders = { ...obsolete, "cache-control": "public, max-age=3600, immutable", "content-security-policy": csp };
  const url = `https://noodle.example${SEARCH}`;
  const rewritten = await mf.dispatchFetch(url);
  assert.ok((await rewritten.text()).includes(META));
  assert.equal(rewritten.headers.get("content-security-policy"), csp);
  for (const key of Object.keys(obsolete)) assert.equal(rewritten.headers.get(key), null, key);
  assert.equal(rewritten.headers.get("cache-control"), "no-store");

  backend = () => new Response(null, { status: 404 });
  const fallback = await mf.dispatchFetch(url);
  assert.equal(await fallback.text(), PAGE);
  for (const [key, value] of Object.entries(originHeaders)) assert.equal(fallback.headers.get(key), value, key);
});

test("a revalidation still gets the shop's tags, and the page carries no validator of index.html", async () => {
  const res = await mf.dispatchFetch(`https://noodle.example${SEARCH}`, {
    headers: { "if-none-match": '"abc"', "if-modified-since": LAST_MODIFIED },
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("etag"), null);
  assert.equal(res.headers.get("last-modified"), null);
  assert.ok((await res.text()).includes(META));
});

test("a single meal record URL requests meal record metadata and rewrites the page", async () => {
  const html = await get("/meal-records/0f8e5d0c-1111-4222-8333-444455556666");

  assert.deepEqual(backendCalls, [
    "/api/v1/og/meal-records/0f8e5d0c-1111-4222-8333-444455556666",
  ]);
  assert.ok(html.includes(MEAL_META));
  assert.equal(html.match(/<title>/g)?.length, 1);
  assert.equal(html.match(/<link rel="canonical"/g)?.length, 1);
  assert.ok(html.includes("特製&#x27;塩&#x27;"));
  assert.ok(html.includes("油 &lt; 魚介 &amp; &quot;出汁&quot; 🍜"));
  assert.ok(!html.includes("&amp;lt;"));
});

test("meal-records index and nested paths pass through without asking the backend", async () => {
  for (const path of ["/meal-records", "/meal-records/", `/meal-records/${ID}/extra`]) {
    assert.equal(await get(path), PAGE, path);
  }
  assert.deepEqual(backendCalls, []);
});
