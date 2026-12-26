// Runs on `noodle-map.marulabs.dev/search*` and `/meal-records/*` (terraform/modules/cloudflare-worker-og).
// Link-preview crawlers do not run the SPA, so shop and meal-record URLs get their OGP tags here.

const DEFAULT_TAGS =
  'head title, head meta[name="description"], head meta[property^="og:"], head meta[name^="twitter:"], head link[rel="canonical"]';
const META_TIMEOUT_MS = 2000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export default {
  async fetch(request, env) {
    if (request.method !== "GET") return fetch(request);
    const url = new URL(request.url);
    const metaPath = targetMetaPath(url);
    if (!metaPath) return fetch(request);

    const [page, meta] = await Promise.all([
      fetch(originRequest(request)),
      fetchMeta(env.BACKEND_ORIGIN, metaPath, url.origin),
    ]);
    return rewritePage(page, meta);
  },
};

function targetMetaPath(url) {
  if (/^\/search\/*$/.test(url.pathname)) {
    const shop = url.searchParams.get("shop");
    return shop && UUID.test(shop) ? `/api/v1/og/shops/${shop.toLowerCase()}` : null;
  }
  const mealMatch = /^\/meal-records\/([^/]+)\/*$/.exec(url.pathname);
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
  if (meta === null || !isHtml(page)) return page;
  const tagged = new HTMLRewriter()
    .on(DEFAULT_TAGS, { element: (e) => e.remove() })
    .on("head", { element: (e) => e.append(meta, { html: true }) })
    .transform(page);
  const response = new Response(tagged.body, tagged);
  // The embedded API response is no-store, even if the static shell was cached.
  response.headers.set("cache-control", "no-store");
  for (const name of [
    "age", "expires", "cdn-cache-control", "cloudflare-cdn-cache-control",
    "etag", "last-modified", "accept-ranges", "content-length",
    "content-digest", "repr-digest", "content-md5", "digest",
  ]) response.headers.delete(name);
  return response;
}

// HTMLRewriter appends raw markup. Accept only the server's escaped OGP tags for this page.
function validFragment(html, origin, path) {
  const token = /[\t\r\n ]*(?:<title>([^<>\0]*)<\/title>|<meta (name|property)="([a-z:_]+)" content="([^"<>\0]*)">|<link rel="canonical" href="([^"<>\0]+)">)/y;
  const fields = new Map();
  const fragment = html.trim();
  while (token.lastIndex < fragment.length) {
    const match = token.exec(fragment);
    if (!match) return false;
    const [, title, attr, key, content, canonical] = match;
    const name = attr ? attr + "=" + key : title !== undefined ? "title" : "canonical";
    if (fields.has(name)) return false;
    fields.set(name, title ?? content ?? canonical);
  }

  const shop = path.startsWith("/api/v1/og/shops/");
  const id = path.slice(path.lastIndexOf("/") + 1);
  const pageUrl = origin + (shop ? "/search?shop=" : "/meal-records/") + id;
  const image = fields.get("property=og:image");
  const prefix = origin + path + "/";
  return fields.size === 12 &&
    fields.has("property=og:title") &&
    fields.get("title") === fields.get("property=og:title") + " | NoodleMap" &&
    fields.has("name=description") &&
    fields.get("name=description") === fields.get("property=og:description") &&
    fields.get("property=og:type") === (shop ? "website" : "article") &&
    fields.get("property=og:site_name") === "NoodleMap" &&
    fields.get("property=og:url") === pageUrl &&
    fields.get("canonical") === pageUrl &&
    image?.startsWith(prefix) && /^[a-f0-9]{16}\.png$/.test(image.slice(prefix.length)) &&
    fields.get("property=og:image:width") === "1200" &&
    fields.get("property=og:image:height") === "630" &&
    fields.get("name=twitter:card") === "summary_large_image";
}

function isHtml(response) {
  const [type, ...params] = (response.headers.get("content-type") ?? "").split(";");
  return response.status === 200 && type.trim().toLowerCase() === "text/html" &&
    params.every((param) => !/^\s*charset\s*=/i.test(param) ||
      /^\s*charset\s*=\s*(?:utf-?8|"utf-?8")\s*$/i.test(param));
}

async function readFragment(response) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let html = "";
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 64 * 1024) return null;
    html += decoder.decode(chunk, { stream: true });
  }
  return html + decoder.decode();
}

async function fetchMeta(origin, metaPath, pageOrigin) {
  try {
    const res = await fetch(`${origin}${metaPath}`, {
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
      redirect: "manual",
    });
    if (!isHtml(res) || !res.body) {
      await res.body?.cancel();
      return null;
    }
    const html = await readFragment(res);
    return html !== null && validFragment(html, pageOrigin, metaPath) ? html : null;
  } catch {
    return null;
  }
}
