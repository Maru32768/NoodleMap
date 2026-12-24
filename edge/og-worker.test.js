import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";

const PAGE = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><title>Maru's Noodle Map</title><meta name="description" content="site"><meta property="og:title" content="site"><meta property="og:image" content="/pwa-512.png"><meta name="twitter:card" content="summary"><link rel="canonical" href="/search"><link rel="icon" href="/favicon.png"></head><body><div id="root"></div></body></html>`;
const META = readFileSync(new URL("../server/src/test/resources/og/shop-meta.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const LAST_MODIFIED = "Thu, 17 Dec 2026 00:00:00 GMT";

let originStatus;
let backend;
let backendCalls;
beforeEach(() => {
  originStatus = 200;
  backend = () => new Response(META, { headers: { "content-type": "text/html; charset=utf-8" } });
  backendCalls = [];
});

const mf = new Miniflare({
  modules: true,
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
    return backend();
  },
});
after(() => mf.dispose());

const get = async (path) => (await mf.dispatchFetch(`https://noodle-map.test${path}`)).text();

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
  for (const path of ["/search", "/search?shop=", "/admin?shop=abc", "/search/extra?shop=abc"]) {
    assert.equal(await get(path), PAGE, path);
  }
  assert.deepEqual(backendCalls, []);
});

test("HEAD and POST keep origin validators and never ask for shop metadata", async () => {
  for (const method of ["HEAD", "POST"]) {
    const res = await mf.dispatchFetch("https://noodle-map.test/search?shop=abc", { method });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("etag"), '"abc"');
    assert.equal(res.headers.get("last-modified"), LAST_MODIFIED);
    assert.equal(await res.text(), method === "HEAD" ? "" : PAGE);
  }
  assert.deepEqual(backendCalls, []);
});

test("non-shop requests preserve conditional headers", async () => {
  const res = await mf.dispatchFetch("https://noodle-map.test/search", {
    headers: { "if-modified-since": LAST_MODIFIED },
  });
  assert.equal(res.status, 304);
  assert.deepEqual(backendCalls, []);
});

test("an origin error preserves its page, status and validators", async () => {
  originStatus = 503;
  const res = await mf.dispatchFetch("https://noodle-map.test/search?shop=x");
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
    assert.equal(await get("/search?shop=x"), PAGE);
  }
});

test("a backend slower than the timeout leaves the page as it is", async () => {
  backend = () => new Promise(() => {});
  const started = Date.now();
  assert.equal(await get("/search?shop=x"), PAGE);
  assert.ok(Date.now() - started < 5000);
});

test("a revalidation still gets the shop's tags, and the page carries no validator of index.html", async () => {
  const res = await mf.dispatchFetch("https://noodle-map.test/search?shop=x", {
    headers: { "if-none-match": '"abc"', "if-modified-since": LAST_MODIFIED },
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("etag"), null);
  assert.equal(res.headers.get("last-modified"), null);
  assert.ok((await res.text()).includes(META));
});

test("a live zine search URL requests zine metadata and rewrites the page", async () => {
  const html = await get("/search?zine=1&title=%E6%96%B0%E5%AE%BF%E7%89%B9%E9%9B%86&fav=80");

  assert.deepEqual(backendCalls, [
    "/api/v1/og/zine?zine=1&title=%E6%96%B0%E5%AE%BF%E7%89%B9%E9%9B%86&fav=80",
  ]);
  assert.ok(html.includes(META));
});

test("a shop param takes precedence over zine=1 on /search", async () => {
  await get("/search?shop=abc&zine=1&title=test");

  assert.deepEqual(backendCalls, ["/api/v1/og/shops/abc"]);
});

test("a single meal record URL requests meal record metadata and rewrites the page", async () => {
  const html = await get("/meal-records/0f8e5d0c-1111-4222-8333-444455556666");

  assert.deepEqual(backendCalls, [
    "/api/v1/og/meal-records/0f8e5d0c-1111-4222-8333-444455556666",
  ]);
  assert.ok(html.includes(META));
});

test("meal-records index and nested paths pass through without asking the backend", async () => {
  for (const path of ["/meal-records", "/meal-records/", "/meal-records/a/b"]) {
    assert.equal(await get(path), PAGE, path);
  }
  assert.deepEqual(backendCalls, []);
});
