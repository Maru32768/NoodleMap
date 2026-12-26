// Runs on `noodle-map.marulabs.dev/search*` and `/meal-records/*` (terraform/modules/cloudflare-worker-og).
// Link-preview crawlers do not run the SPA, so shop and meal-record URLs get their OGP tags here.

const DEFAULT_TAGS =
  'title, meta[name="description"], meta[property^="og:"], meta[name^="twitter:"], link[rel="canonical"]';
const META_TIMEOUT_MS = 2000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export default {
  async fetch(request, env) {
    const metaPath = targetMetaPath(request);
    if (!metaPath) return fetch(request);

    const [page, meta] = await Promise.all([
      fetch(originRequest(request)),
      fetchMeta(env.BACKEND_ORIGIN, metaPath),
    ]);
    return rewritePage(page, meta);
  },
};

function targetMetaPath(request) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.pathname === "/search") {
    const shop = url.searchParams.get("shop");
    return shop && UUID.test(shop) ? `/api/v1/og/shops/${shop.toLowerCase()}` : null;
  }
  const mealMatch = /^\/meal-records\/([^/]+)$/.exec(url.pathname);
  if (!mealMatch) return null;
  try {
    const id = decodeURIComponent(mealMatch[1]);
    return UUID.test(id) ? `/api/v1/og/meal-records/${id.toLowerCase()}` : null;
  } catch {
    return null;
  }
}

function originRequest(request) {
  // index.html's validators say nothing about the entity's tags, so a 304 would keep stale ones.
  const headers = new Headers(request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  return new Request(request, { headers });
}

function rewritePage(page, meta) {
  if (meta === null || !page.ok) return page;
  const tagged = new HTMLRewriter()
    .on(DEFAULT_TAGS, { element: (e) => e.remove() })
    .on("head", { element: (e) => e.append(meta, { html: true }) })
    .transform(page);
  const response = new Response(tagged.body, tagged);
  response.headers.delete("etag");
  response.headers.delete("last-modified");
  return response;
}

async function fetchMeta(origin, metaPath) {
  try {
    const res = await fetch(`${origin}${metaPath}`, {
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
    });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}
