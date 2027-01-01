import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";

const VM_IP = "203.0.113.7";
const MINUTE = 60 * 1000;

let discordStatus;
let discordPosts;
let siteStatus;
let siteUserAgents;
const mf = new Miniflare({
  modules: true,
  compatibilityDate: "2026-08-06",
  scriptPath: fileURLToPath(new URL("./monitor-worker.js", import.meta.url)),
  bindings: {
    DISCORD_WEBHOOK_URL: "https://discord.test/hook",
    SITE_ORIGIN: "https://site.test",
    VM_IP,
  },
  r2Buckets: ["STATE"],
  async outboundService(request) {
    const url = new URL(request.url);
    if (url.host === "discord.test") {
      const post = await request.json();
      discordPosts.push(post);
      const status = typeof discordStatus === "function" ? discordStatus(post) : discordStatus;
      return status instanceof Promise ? status : new Response(null, { status });
    }
    siteUserAgents.push(request.headers.get("user-agent"));
    return new Response("page", { status: siteStatus[url.pathname] ?? 200 });
  },
});
after(() => mf.dispose());

const state = await mf.getR2Bucket("STATE");
const stored = async (key) => (await state.get(key))?.json();
const store = (key, value) => state.put(key, JSON.stringify(value));

beforeEach(async () => {
  discordStatus = 204;
  discordPosts = [];
  siteStatus = {};
  siteUserAgents = [];
  await state.delete(["vm.json", "edge.json"]);
});

const report = (body, ip = VM_IP) =>
  mf.dispatchFetch("https://noodle.example/_monitor/report", {
    method: "POST",
    headers: { "cf-connecting-ip": ip },
    body,
  });
const cron = async () => (await mf.getWorker()).scheduled({ cron: "*/5 * * * *" });
const history = (ip = VM_IP) =>
  mf.dispatchFetch("https://noodle.example/_monitor/history", { headers: { "cf-connecting-ip": ip } });
const HOUR = 60 * MINUTE;
const hourOf = (ms) => new Date(Math.floor(ms / HOUR) * HOUR).toISOString();
const messages = () => discordPosts.map((post) => post.content);

test("a problem is announced when it starts and when it ends, not while it lasts", async () => {
  assert.equal((await report("disk-root\tディスク使用率が91%: /\n")).status, 200);
  assert.equal((await report("disk-root\tディスク使用率が92%: /\n")).status, 200);
  assert.deepEqual(messages(), ["🔴 ディスク使用率が91%: /"]);

  assert.equal((await report("")).status, 200);
  assert.deepEqual(messages().slice(1), ["🟢 解消: ディスク使用率が92%: /"]);
  assert.deepEqual((await stored("vm.json")).problems, {});
});

test("several changes go out as one message that cannot mention anyone", async () => {
  await report("swap\tスワップ使用率が60%\nserver\tサーバーが/healthに応答しない@everyone\n");
  assert.deepEqual(discordPosts, [{
    content: "🔴 スワップ使用率が60%\n🔴 サーバーが/healthに応答しない@everyone",
    allowed_mentions: { parse: [] },
  }]);
});

test("only the VM's address may report, and only to the report path", async () => {
  assert.equal((await report("swap\tスワップ使用率が60%\n", "198.51.100.1")).status, 403);
  assert.equal((await mf.dispatchFetch("https://noodle.example/_monitor/report")).status, 404);
  assert.equal((await mf.dispatchFetch("https://noodle.example/_monitor/other", { method: "POST" })).status, 404);
  assert.deepEqual(messages(), []);
  assert.equal(await stored("vm.json"), undefined);
});

test("a report that is not lines of an id, a tab and a message is refused whole", async () => {
  for (const body of ["Disk full\n", "disk-root\n", "swap full\n", `swap\t${"x".repeat(301)}\n`, "swap\tok\nBad\tline\n"]) {
    assert.equal((await report(body)).status, 400, body);
  }
  assert.deepEqual(messages(), []);
  assert.equal(await stored("vm.json"), undefined);
});

test("an inherited property name is still a new problem", async () => {
  await report("constructor\t壊れた\n");
  assert.deepEqual(messages(), ["🔴 壊れた"]);
});

test("a message Discord refused is sent again with the next report, and the report still counts", async () => {
  discordStatus = 500;
  const before = Date.now();
  assert.equal((await report("swap\tスワップ使用率が60%\n")).status, 502);
  const kept = await stored("vm.json");
  assert.deepEqual(kept.problems, {});
  assert.ok(kept.at >= before);

  discordStatus = 204;
  assert.equal((await report("swap\tスワップ使用率が60%\n")).status, 200);
  assert.equal(messages().length, 2);
  assert.deepEqual((await stored("vm.json")).problems, { swap: "スワップ使用率が60%" });
});

test("the site is reported down on the second failed check in a row, and up again on the next good one", async () => {
  siteStatus = { "/api/v1/tags": 502 };
  await cron();
  assert.deepEqual(messages(), []);
  await cron();
  await cron();
  assert.deepEqual(messages(), ["🔴 サイトが応答しない: /api/v1/tags → HTTP 502"]);

  siteStatus = {};
  await cron();
  assert.deepEqual(messages().slice(1), ["🟢 解消: サイトが応答しない: /api/v1/tags → HTTP 502"]);
});

test("a site that fails again before its recovery was announced is still down", async () => {
  siteStatus = { "/": 500 };
  await cron();
  await cron();
  siteStatus = {};
  discordStatus = 500;
  await cron();
  siteStatus = { "/": 500 };
  discordStatus = 204;
  await cron();
  assert.deepEqual(messages().filter((message) => message.startsWith("🟢")).length, 1, "only the refused one");
  assert.deepEqual(Object.keys((await stored("edge.json")).problems), ["site"]);
});

test("many changes are split over messages that Discord accepts, and none is dropped", async () => {
  const lines = Array.from({ length: 12 }, (_, i) => `p${i}\t${String(i).padStart(2, "0")}${"あ".repeat(298)}`);
  assert.equal((await report(lines.join("\n") + "\n")).status, 200);
  assert.ok(messages().every((message) => message.length <= 2000), "Discord refuses longer messages");
  assert.deepEqual(messages().join("\n").split("\n"), lines.map((line) => "🔴 " + line.split("\t")[1]));
});

test("the checks name themselves, so that the server can leave them out of its request counts", async () => {
  await cron();
  assert.deepEqual(siteUserAgents, ["noodle-map-monitor", "noodle-map-monitor"]);
});

test("one failed check between good ones is not reported", async () => {
  siteStatus = { "/": 521 };
  await cron();
  siteStatus = {};
  await cron();
  siteStatus = { "/": 521 };
  await cron();
  assert.deepEqual(messages(), []);
});

test("a VM that stopped reporting is announced once, and again when it comes back", async () => {
  await cron();
  assert.deepEqual(messages(), [], "nothing is missing before the first report");

  await store("vm.json", { at: Date.now() - 16 * MINUTE, problems: {} });
  await cron();
  await cron();
  assert.deepEqual(messages(), ["🔴 VMからの報告が15分以上届いていない"]);

  await report("");
  await cron();
  assert.deepEqual(messages().slice(1), ["🟢 解消: VMからの報告が15分以上届いていない"]);
});

test("a report notices that the cron stopped, and tells the VM what the cron last saw", async () => {
  const fresh = await report("");
  assert.deepEqual(await fresh.json(), { edge: null });
  assert.deepEqual(messages(), [], "nothing is missing before the first cron run");

  const edge = { at: Date.now() - 16 * MINUTE, problems: {}, suspect: null };
  await store("edge.json", edge);
  const stale = await report("");
  assert.deepEqual(await stale.json(), { edge });
  assert.deepEqual(messages(), ["🔴 Workerの定期チェックが15分以上動いていない"]);

  await cron();
  await report("");
  assert.deepEqual(messages().slice(1), ["🟢 解消: Workerの定期チェックが15分以上動いていない"]);
});

test("the history lists each problem from its announcement to the announcement of its end", async () => {
  const before = Date.now();
  await report("swap\tスワップ使用率が60%\n");
  await report("swap\tスワップ使用率が70%\ndisk-root\tディスク使用率が91%: /\n");
  await report("disk-root\tディスク使用率が91%: /\n");
  siteStatus = { "/": 503 };
  await cron();
  await cron();

  const { incidents } = await (await history()).json();
  assert.deepEqual(
    incidents.map(({ id, message, to }) => [id, message, to !== undefined]),
    [
      ["swap", "スワップ使用率が60%", true],
      ["disk-root", "ディスク使用率が91%: /", false],
      ["site", "サイトが応答しない: / → HTTP 503", false],
    ],
  );
  const [swap, disk] = incidents;
  assert.ok(Date.parse(swap.from) >= before && swap.to >= swap.from && disk.from <= swap.to, "in the order they happened");
});

test("a change that Discord refused is not in the history until it is announced", async () => {
  discordStatus = 500;
  await report("swap\tスワップ使用率が60%\n");
  assert.deepEqual((await (await history()).json()).incidents, []);

  discordStatus = 204;
  await report("swap\tスワップ使用率が60%\n");
  discordStatus = 500;
  await report("");
  const [open] = (await (await history()).json()).incidents;
  assert.equal(open.to, undefined, "its end was not announced");
});

test("the history counts the checks of the site by the hour, the failed ones that were not announced too", async () => {
  const started = Date.now();
  siteStatus = { "/api/v1/tags": 502 };
  await cron();
  siteStatus = {};
  await cron();
  await cron();
  assert.deepEqual(messages(), []);

  const { siteChecks } = await (await history()).json();
  // The three runs may have fallen on either side of a full hour.
  assert.ok(siteChecks.every(({ hour }) => hour === hourOf(started) || hour === hourOf(Date.now())));
  assert.deepEqual(
    [siteChecks.reduce((sum, { total }) => sum + total, 0), siteChecks.reduce((sum, { failed }) => sum + failed, 0)],
    [3, 1],
  );
});

test("checks are kept for 30 days and the newest 100 incidents", async () => {
  const hour = Math.floor(Date.now() / HOUR);
  const old = Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, message: "前の異常", from: i, to: i + 1 }));
  await store("edge.json", {
    at: Date.now(),
    problems: {},
    suspect: null,
    incidents: old,
    // The cron run below may fall into the next hour, which drops one more.
    checks: { [hour - 30 * 24 - 1]: [12, 12], [hour - 30 * 24 + 2]: [12, 1] },
  });
  await store("vm.json", { at: Date.now() - 16 * MINUTE, problems: {} });
  await cron();

  const { incidents, siteChecks } = await (await history()).json();
  assert.deepEqual(siteChecks.slice(0, -1), [{ hour: hourOf((hour - 30 * 24 + 2) * HOUR), total: 12, failed: 1 }]);
  assert.equal(incidents.length, 100);
  assert.deepEqual(incidents.slice(0, 1).map(({ id }) => id), ["p1"]);
  assert.deepEqual(incidents.at(-1).message, "VMからの報告が15分以上届いていない");
});

test("only the VM's address may read the history, and the report's answer leaves it out", async () => {
  await report("swap\tスワップ使用率が60%\n");
  await cron();
  assert.equal((await history("198.51.100.1")).status, 403);
  assert.equal((await mf.dispatchFetch("https://noodle.example/_monitor/history", { method: "POST" })).status, 404);

  const { edge } = await (await report("")).json();
  assert.deepEqual(Object.keys(edge), ["at", "problems", "suspect"]);
});

test("the messages that Discord took are announced, and only the others are sent again", async () => {
  const lines = Array.from({ length: 6 }, (_, i) => `p${i}\t異常${i}`);
  discordStatus = () => (discordPosts.length === 1 ? 204 : 500);
  assert.equal((await report(lines.join("\n") + "\n")).status, 502);
  assert.deepEqual(Object.keys((await stored("vm.json")).problems), ["p0", "p1", "p2", "p3", "p4"]);
  assert.equal((await (await history()).json()).incidents.length, 5);

  discordStatus = 204;
  assert.equal((await report(lines.join("\n") + "\n")).status, 200);
  assert.deepEqual(messages().slice(2), ["🔴 異常5"]);

  // Of six ends, Discord takes the first five.
  discordStatus = () => (discordPosts.length === 4 ? 204 : 500);
  assert.equal((await report("")).status, 502);
  assert.deepEqual((await stored("vm.json")).problems, { p5: "異常5" });
  const { incidents } = await (await history()).json();
  assert.deepEqual(incidents.map(({ id, to }) => [id, to !== undefined]), [
    ["p0", true], ["p1", true], ["p2", true], ["p3", true], ["p4", true], ["p5", false],
  ]);
});

test("of two reports that overlap, the one that finishes last is refused and counts once it is sent again", async () => {
  // Before the first write there is no earlier one to tell a later one from.
  await report("");
  // Discord keeps the first report waiting until the second one has been stored.
  let release;
  const held = new Promise((resolve) => (release = () => resolve(new Response(null, { status: 204 }))));
  discordStatus = (post) => (post.content === "🔴 スワップ使用率が60%" && discordPosts.length === 1 ? held : 204);
  const slow = report("swap\tスワップ使用率が60%\n");
  while (discordPosts.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await report("disk-root\tディスク使用率が91%: /\n")).status, 200);
  release();
  assert.equal((await slow).status, 503);
  assert.deepEqual(Object.keys((await stored("vm.json")).problems), ["disk-root"], "the refused report wrote nothing");

  assert.equal((await report("swap\tスワップ使用率が60%\n")).status, 200);
  const { incidents } = await (await history()).json();
  assert.deepEqual(incidents.map(({ id, to }) => [id, to !== undefined]), [["disk-root", true], ["swap", false]]);
});
