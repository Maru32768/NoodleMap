// Tells Discord when NoodleMap breaks and when it recovers (terraform/modules/cloudflare-worker-monitor).
// Every five minutes the VM posts its problems to `/_monitor/report` (deploy/monitor/monitor.sh), and a
// cron run here checks the site from outside. Each side also notices when the other goes quiet: a VM
// that is down cannot report itself, and a cron that stopped cannot either.

const REPORT_PATH = "/_monitor/report";
const STALE_MS = 15 * 60 * 1000;
const PROBE_TIMEOUT_MS = 8000;
// Far below the 20 seconds monitor.sh waits for an answer, so that its retry cannot overlap this request.
const DISCORD_TIMEOUT_MS = 5000;
// Discord refuses a message over 2000 characters, and a line is at most 310.
const LINES_PER_MESSAGE = 5;
// `/` is served by Nginx alone; the tag list goes through the server and its database.
const PROBE_PATHS = ["/", "/api/v1/tags"];

// One object per writer, so that a report and a cron run that overlap cannot undo each other's write.
const VM_STATE = "vm.json";
const EDGE_STATE = "edge.json";

export default {
  async fetch(request, env) {
    if (request.method !== "POST" || new URL(request.url).pathname !== REPORT_PATH) {
      return new Response(null, { status: 404 });
    }
    // Cloudflare sets this header itself, so a client cannot claim the VM's address.
    if (!env.VM_IP || request.headers.get("cf-connecting-ip") !== env.VM_IP) {
      return new Response(null, { status: 403 });
    }
    const problems = parseReport(await request.text());
    if (!problems) return new Response(null, { status: 400 });

    const now = Date.now();
    const [previous, edge] = await Promise.all([load(env, VM_STATE), load(env, EDGE_STATE)]);
    if (edge && now - edge.at > STALE_MS) problems.cron = "Workerの定期チェックが15分以上動いていない";
    const announced = await announce(env, previous?.problems, problems);
    await save(env, VM_STATE, { at: now, problems: announced });
    return Response.json({ edge }, { status: announced === problems ? 200 : 502 });
  },

  async scheduled(_controller, env) {
    const now = Date.now();
    const [vm, previous] = await Promise.all([load(env, VM_STATE), load(env, EDGE_STATE)]);
    const failure = await probe(env.SITE_ORIGIN);
    const problems = {};
    // A deploy restarts the server for a few seconds, so one failed check alone does not start an
    // outage. One that was announced lasts until a check succeeds.
    if (failure && (previous?.suspect || previous?.problems.site)) problems.site = failure;
    // Nothing to miss before the VM's first report.
    if (vm && now - vm.at > STALE_MS) problems.heartbeat = "VMからの報告が15分以上届いていない";
    const announced = await announce(env, previous?.problems, problems);
    await save(env, EDGE_STATE, { at: now, problems: announced, suspect: failure });
  },
};

/** One problem per line, as an id, a tab and a message. Returns null for anything else. */
function parseReport(text) {
  const problems = {};
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const match = /^([a-z0-9-]{1,40})\t(.{1,300})$/u.exec(line);
    if (!match) return null;
    problems[match[1]] = match[2];
  }
  return Object.keys(problems).length <= 30 ? problems : null;
}

/**
 * Tells Discord which problems started and which ended, and returns the problems to store: `after`,
 * or `before` when Discord did not take the message, so that the next run finds the same changes
 * and sends them again.
 */
async function announce(env, before = {}, after) {
  const lines = [
    ...Object.keys(after).filter((id) => !Object.hasOwn(before, id)).map((id) => `🔴 ${after[id]}`),
    ...Object.keys(before).filter((id) => !Object.hasOwn(after, id)).map((id) => `🟢 解消: ${before[id]}`),
  ];
  return (await send(env, lines)) ? after : before;
}

async function send(env, lines) {
  try {
    for (let i = 0; i < lines.length; i += LINES_PER_MESSAGE) {
      const res = await fetch(env.DISCORD_WEBHOOK_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content: lines.slice(i, i + LINES_PER_MESSAGE).join("\n"),
          allowed_mentions: { parse: [] },
        }),
        signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (!res.ok) {
        console.error(`Discord answered ${res.status}`);
        return false;
      }
    }
    return true;
  } catch (error) {
    console.error(`Discord request failed: ${error}`);
    return false;
  }
}

async function probe(origin) {
  for (const path of PROBE_PATHS) {
    const failure = await check(origin + path);
    if (failure) return `サイトが応答しない: ${path} → ${failure}`;
  }
  return null;
}

async function check(url) {
  try {
    const res = await fetch(url, {
      // The server leaves requests with this User-Agent out of its request counts (stats/RequestCounts.kt).
      headers: { "user-agent": "noodle-map-monitor" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: "manual",
    });
    await res.body?.cancel();
    return res.status === 200 ? null : `HTTP ${res.status}`;
  } catch (error) {
    return error?.name === "TimeoutError" ? "タイムアウト" : "接続エラー";
  }
}

async function load(env, key) {
  const object = await env.STATE.get(key);
  return object ? object.json() : null;
}

function save(env, key, value) {
  return env.STATE.put(key, JSON.stringify(value));
}
