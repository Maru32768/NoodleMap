// Tells Discord when NoodleMap breaks and when it recovers (terraform/modules/cloudflare-worker-monitor).
// Every five minutes the VM posts its problems to `/_monitor/report` (deploy/monitor/monitor.sh), and a
// cron run here checks the site from outside. Each side also notices when the other goes quiet: a VM
// that is down cannot report itself, and a cron that stopped cannot either. The server reads what was
// announced and how the checks went from `/_monitor/history`, for its dashboard.

const REPORT_PATH = "/_monitor/report";
const HISTORY_PATH = "/_monitor/history";
const STALE_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// As long as the server keeps its own figures (stats/RequestCounts.kt).
const CHECK_HOURS_KEPT = 30 * 24;
const INCIDENTS_KEPT = 100;
const PROBE_TIMEOUT_MS = 8000;
// Far below the 20 seconds monitor.sh waits for an answer, so that its retry cannot overlap this request.
const DISCORD_TIMEOUT_MS = 5000;
// Discord refuses a message over 2000 characters, and a line is at most 310.
const LINES_PER_MESSAGE = 5;
// `/` is served by Nginx alone; the tag list goes through the server and its database.
const PROBE_PATHS = ["/", "/api/v1/tags"];

// One object per writer, so that a report and a cron run that overlap cannot undo each other's write.
// Two runs of one writer that overlap are told apart by the object's etag (see `save`).
const VM_STATE = "vm.json";
const EDGE_STATE = "edge.json";

export default {
  async fetch(request, env) {
    const call = `${request.method} ${new URL(request.url).pathname}`;
    if (call !== `POST ${REPORT_PATH}` && call !== `GET ${HISTORY_PATH}`) {
      return new Response(null, { status: 404 });
    }
    // Cloudflare sets this header itself, so a client cannot claim the VM's address.
    if (!env.VM_IP || request.headers.get("cf-connecting-ip") !== env.VM_IP) {
      return new Response(null, { status: 403 });
    }
    if (request.method === "GET") return history(env);
    const problems = parseReport(await request.text());
    if (!problems) return new Response(null, { status: 400 });

    const now = Date.now();
    const [previous, edge] = await Promise.all([load(env, VM_STATE), load(env, EDGE_STATE)]);
    if (edge && now - edge.at > STALE_MS) problems.cron = "Workerの定期チェックが15分以上動いていない";
    const announced = await announce(env, previous?.problems, problems);
    const saved = await save(env, VM_STATE, previous, {
      at: now,
      problems: announced,
      incidents: incidentsAfter(previous, announced),
    });
    // monitor.sh logs the answer, so the history stays out of it. Its curl sends the report again
    // after a 502 or a 503.
    return Response.json(
      { edge: edge && { at: edge.at, problems: edge.problems, suspect: edge.suspect } },
      { status: !saved ? 503 : announced === problems ? 200 : 502 },
    );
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
    const hour = Math.floor(now / HOUR_MS);
    const [total, failed] = previous?.checks?.[hour] ?? [0, 0];
    const saved = await save(env, EDGE_STATE, previous, {
      at: now,
      problems: announced,
      suspect: failure,
      incidents: incidentsAfter(previous, announced),
      // Every failed check counts here, the single ones that are not announced too.
      checks: {
        ...Object.fromEntries(
          Object.entries(previous?.checks ?? {}).filter(([kept]) => Number(kept) > hour - CHECK_HOURS_KEPT),
        ),
        [hour]: [total + 1, failed + (failure ? 1 : 0)],
      },
    });
    // The run that wrote first has counted its own check; the next run finds the changes again.
    if (!saved) console.error("another cron run wrote its state first; this run is not recorded");
  },
};

/**
 * The incidents of `state` after the change to `problems`: each announced problem, from its
 * announcement to the announcement of its end. Only the newest are kept.
 */
function incidentsAfter(state, problems) {
  // Read now that Discord has the message: the checks before it can take seconds.
  const now = Date.now();
  const incidents = (state?.incidents ?? []).map((incident) =>
    incident.to === undefined && !Object.hasOwn(problems, incident.id) ? { ...incident, to: now } : incident,
  );
  for (const id of Object.keys(problems)) {
    if (!Object.hasOwn(state?.problems ?? {}, id)) incidents.push({ id, message: problems[id], from: now });
  }
  return incidents.slice(-INCIDENTS_KEPT);
}

/** What both writers keep, as the server's MonitorHistory (typespec/main.tsp). */
async function history(env) {
  const [vm, edge] = await Promise.all([load(env, VM_STATE), load(env, EDGE_STATE)]);
  const time = (ms) => new Date(ms).toISOString();
  return Response.json({
    incidents: [...(vm?.incidents ?? []), ...(edge?.incidents ?? [])]
      .sort((a, b) => a.from - b.from)
      .map(({ id, message, from, to }) => ({ id, message, from: time(from), to: to && time(to) })),
    // An object lists its whole-number keys in ascending order, so the hours come oldest first.
    siteChecks: Object.entries(edge?.checks ?? {}).map(([hour, [total, failed]]) => ({
      hour: time(hour * HOUR_MS),
      total,
      failed,
    })),
  });
}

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
 * or, when Discord did not take every message, `before` with the changes it did take, so that the
 * next run finds the other changes again and sends those.
 */
async function announce(env, before = {}, after) {
  const started = Object.keys(after).filter((id) => !Object.hasOwn(before, id));
  const ended = Object.keys(before).filter((id) => !Object.hasOwn(after, id));
  const sent = await send(env, [
    ...started.map((id) => `🔴 ${after[id]}`),
    ...ended.map((id) => `🟢 解消: ${before[id]}`),
  ]);
  if (sent === started.length + ended.length) return after;
  const announced = { ...before };
  for (const id of started.slice(0, sent)) announced[id] = after[id];
  for (const id of ended.slice(0, Math.max(0, sent - started.length))) delete announced[id];
  return announced;
}

/** Returns how many of `lines` Discord took, from the first one on. */
async function send(env, lines) {
  let i = 0;
  try {
    for (; i < lines.length; i += LINES_PER_MESSAGE) {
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
        return i;
      }
    }
  } catch (error) {
    console.error(`Discord request failed: ${error}`);
  }
  return Math.min(i, lines.length);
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
  return object ? { ...(await object.json()), etag: object.etag } : null;
}

/**
 * Writes `value` over `previous`, the state that `load` gave, and returns false without writing
 * when another run has written since: this run's record would undo that one's.
 */
async function save(env, key, previous, value) {
  const written = await env.STATE.put(
    key,
    JSON.stringify(value),
    // Before the first write there is nothing to compare with.
    previous ? { onlyIf: { etagMatches: previous.etag } } : undefined,
  );
  return written !== null;
}
