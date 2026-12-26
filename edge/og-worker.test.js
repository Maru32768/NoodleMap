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
let backend;
let backendCalls;
beforeEach(() => {
  originStatus = 200;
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
      return new Response(request.method === "HEAD" ? null : PAGE, {
        status: originStatus,
        headers: { "content-type": "text/html", etag: '"abc"', "last-modified": LAST_MODIFIED },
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
