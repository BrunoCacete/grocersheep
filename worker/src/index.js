// GrocerSheep price server (Cloudflare Worker). Developed by Chlozh Digital.
//
// Phones ask this server for prices instead of calling Apify themselves. Results are kept in a
// shared cache (Cloudflare KV), per supermarket and per search, so once anyone has searched for
// "milk" at Tesco, everyone else gets that answer instantly and for free for the next few hours.
//
// The Apify token is a secret of this Worker (`npx wrangler secret put APIFY_TOKEN`); it never
// reaches the phones. Spending is limited three ways: per-visitor rate limit, a daily cap on
// Apify runs, and (outside this code) the monthly usage limit in the Apify console.
//
// API: POST /search  { query: "semi skimmed milk", stores: ["tesco", "asda"], perStore: 10 }
//   →  { rows: [...], cached: ["tesco"], fetched: ["asda"] }
//      GET /health  →  { ok: true }

const ACTOR = 'yappman~uk-supermarket-price-scraper';
const STORES = ['tesco', 'sainsburys', 'asda', 'morrisons', 'aldi'];
const PER_STORE = [5, 10]; // 5 for list imports, 10 for normal searches
const MAX_PER_STORE = 10;
const CACHE_HOURS = 8; // supermarket prices change at most about once a day
const EMPTY_CACHE_HOURS = 1; // "nothing found" is checked again sooner
const KEY_VERSION = 'v1';

// Only these fields are kept in the cache (the app needs nothing else).
const FIELDS = [
  'retailer', 'retailerProductId', 'name', 'packSize', 'price', 'wasPrice', 'loyaltyPrice', 'promotionText',
  'unitPriceGbpPerKg', 'unitPriceGbpPerLitre', 'unitPriceGbpPerEach', 'imageUrl', 'url',
];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const cors = allowed.includes(origin)
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin',
        }
      : {};
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });
    if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true }, 200, cors);
    if (url.pathname !== '/search' || request.method !== 'POST') return json({ error: 'Not found.' }, 404, cors);

    try {
      // Browsers always send Origin, so this keeps other websites from using the server.
      // (It is not a lock against scripts; the rate limit and daily cap handle those.)
      if (!cors['Access-Control-Allow-Origin']) throw new HttpError(403, 'This site is not allowed to use the GrocerSheep price server.');
      const { query, stores, perStore } = await readSearch(request);
      return json(await search(env, ctx, request, query, stores, perStore), 200, cors);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      return json({ error: status === 500 ? 'Something went wrong on the price server. Please try again.' : err.message }, status, cors);
    }
  },
};

async function readSearch(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, 'The request could not be read.');
  }
  const query = String(body?.query ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!query) throw new HttpError(400, 'Please type something to search for.');
  if (query.length > 80) throw new HttpError(400, 'That search is too long (80 characters at most).');
  const stores = [...new Set(Array.isArray(body.stores) ? body.stores : [])].filter((s) => STORES.includes(s));
  if (!stores.length) throw new HttpError(400, 'Please choose at least one supermarket.');
  const perStore = PER_STORE.includes(body.perStore) ? body.perStore : MAX_PER_STORE;
  return { query, stores, perStore };
}

const cacheKey = (store, perStore, query) => `${KEY_VERSION}|${store}|${perStore}|${query}`;

// Cached rows for one shop; a full search (10 per shop) also answers an import (5 per shop).
async function fromCache(env, store, perStore, query) {
  for (const size of PER_STORE.filter((n) => n >= perStore).reverse()) {
    const rows = await env.CACHE.get(cacheKey(store, size, query), 'json');
    if (rows) return rows.slice(0, perStore);
  }
  return null;
}

async function search(env, ctx, request, query, stores, perStore) {
  const found = await Promise.all(stores.map((s) => fromCache(env, s, perStore, query)));
  const cached = stores.filter((_, i) => found[i]);
  const missing = stores.filter((_, i) => !found[i]);
  const rows = found.filter(Boolean).flat();

  if (missing.length) {
    await checkLimits(env, ctx, request);
    const fresh = await runActor(env, query, missing, perStore);
    for (const store of missing) {
      const mine = fresh.filter((r) => r.retailer === store).slice(0, perStore);
      rows.push(...mine);
      ctx.waitUntil(
        env.CACHE.put(cacheKey(store, perStore, query), JSON.stringify(mine), {
          expirationTtl: (mine.length ? CACHE_HOURS : EMPTY_CACHE_HOURS) * 3600,
        }).catch((e) => console.error('Cache write failed', e)), // e.g. the daily KV write quota is used up
      );
    }
  }
  return { rows, cached, fetched: missing };
}

// Called only when Apify will actually be paid, so cached searches are never limited.
async function checkLimits(env, ctx, request) {
  if (env.SEARCH_LIMITER) {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const { success } = await env.SEARCH_LIMITER.limit({ key: ip });
    if (!success) throw new HttpError(429, "You're searching very quickly. Please wait a minute and try again.");
  }
  const cap = Number(env.DAILY_RUN_LIMIT || 0);
  if (cap > 0) {
    const key = `runs|${new Date().toISOString().slice(0, 10)}`;
    const runs = Number(await env.CACHE.get(key)) || 0; // approximate: KV is not a strict counter
    if (runs >= cap) throw new HttpError(503, 'GrocerSheep has reached its live-price limit for today. Please try again tomorrow.');
    ctx.waitUntil(env.CACHE.put(key, String(runs + 1), { expirationTtl: 2 * 86400 }).catch(() => {}));
  }
}

async function runActor(env, query, stores, perStore) {
  if (!env.APIFY_TOKEN) throw new HttpError(500, 'The price server has no Apify token.');
  let res;
  try {
    res = await fetch(`https://api.apify.com/v2/acts/${ACTOR}/run-sync-get-dataset-items?timeout=150&clean=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.APIFY_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'search', retailers: stores, queries: [query], maxItems: perStore * stores.length }),
    });
  } catch {
    throw new HttpError(502, "The price server couldn't reach the supermarkets. Please try again.");
  }
  if (!res.ok) {
    console.error('Apify error', res.status, (await res.text()).slice(0, 500));
    throw new HttpError(502, `The supermarkets didn't answer properly (${res.status}). Please try again.`);
  }
  const data = await res.json().catch(() => []);
  return (Array.isArray(data) ? data : [])
    .filter((r) => r && stores.includes(r.retailer) && Number.isFinite(Number(r.price)))
    .map((r) => Object.fromEntries(FIELDS.filter((f) => r[f] != null).map((f) => [f, r[f]])));
}

function json(data, status, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}
