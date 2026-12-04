// Live prices and sync.
// - Live prices: actor "yappman/uk-supermarket-price-scraper". When SERVER_URL is set they come
//   from the GrocerSheep price server (worker/), which shares a cache between everyone and holds
//   its own Apify token. Otherwise the browser calls Apify with the user's token.
// - Sync: a private key-value store named "grocersheep" in the user's own Apify account
//   holds the loyalty cards and the shopping list, so phone and computer stay in step.
// The token lives only in this device's browser storage; it is never part of the site's code.
import { unitFromPack } from './units.js';

const API = 'https://api.apify.com/v2';
const ACTOR = 'yappman~uk-supermarket-price-scraper';
const KV_NAME = 'grocersheep';
const RECORD = 'profile';
export const MAX_PER_STORE = 10;

// Address of the GrocerSheep price server, e.g. 'https://grocersheep-prices.<name>.workers.dev'.
// Empty = no server: live prices need the user's own Apify token, as before.
export const SERVER_URL = 'https://grocersheep-prices.chlozh.workers.dev';
export const hasServer = !!SERVER_URL;

async function call(token, path, { method = 'GET', body, timeoutMs = 30000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(API + path, {
      method,
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Your Apify token was not accepted. Please check it on the Cards page.'), { auth: true });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Apify returned an error (${res.status}). Please try again.`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Apify took too long to answer. Please try again.');
    if (err instanceof TypeError) throw Object.assign(new Error("Couldn't reach Apify. Check your connection."), { offline: true });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Returns the Apify username for a token (also proves the token works).
export async function verifyToken(token) {
  const res = await call(token, '/users/me');
  return res && res.data ? res.data.username : null;
}

// ---------- Live prices ----------
function unitOf(row) {
  if (row.unitPriceGbpPerKg != null) return { value: row.unitPriceGbpPerKg, measure: 'kg' };
  if (row.unitPriceGbpPerLitre != null) return { value: row.unitPriceGbpPerLitre, measure: 'l' };
  if (row.unitPriceGbpPerEach != null) return { value: row.unitPriceGbpPerEach, measure: 'each' };
  return unitFromPack(Number(row.price), row.packSize, row.name);
}

function toProduct(row) {
  return {
    id: `${row.retailer}-${row.retailerProductId}`,
    store: row.retailer,
    name: row.name,
    packSize: row.packSize || null,
    price: Number(row.price),
    wasPrice: row.wasPrice ?? null,
    loyaltyPrice: row.loyaltyPrice ?? null,
    promotionText: row.promotionText ?? null,
    unit: unitOf(row),
    imageUrl: typeof row.imageUrl === 'string' && row.imageUrl.startsWith('https://') ? row.imageUrl : null,
    url: typeof row.url === 'string' && row.url.startsWith('https://') ? row.url : null,
    emoji: null,
  };
}

async function searchServer(query, stores, perStore) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 170000);
  try {
    const res = await fetch(`${SERVER_URL}/search`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, stores, perStore }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error((data && data.error) || `The price server returned an error (${res.status}). Please try again.`);
    return data && data.rows;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('The supermarkets took too long to answer. Please try again.');
    if (err instanceof TypeError) throw Object.assign(new Error("Couldn't reach the price server. Check your connection."), { offline: true });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// `token` is only used when there is no price server.
export async function searchLive(token, query, stores, perStore = MAX_PER_STORE) {
  const rows = hasServer
    ? await searchServer(query, stores, perStore)
    : await call(token, `/acts/${ACTOR}/run-sync-get-dataset-items?timeout=150&clean=true`, {
      method: 'POST',
      timeoutMs: 170000,
      body: { mode: 'search', retailers: stores, queries: [query], maxItems: perStore * stores.length },
    });
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && stores.includes(r.retailer) && Number.isFinite(Number(r.price)))
    .map(toProduct);
}

// ---------- Sync (key-value store) ----------
export async function openStore(token) {
  // Returns the existing store with this name, or creates it.
  const res = await call(token, `/key-value-stores?name=${KV_NAME}`, { method: 'POST' });
  return res.data.id;
}

export async function loadProfile(token, storeId) {
  return call(token, `/key-value-stores/${storeId}/records/${RECORD}`);
}

export async function saveProfile(token, storeId, profile) {
  await call(token, `/key-value-stores/${storeId}/records/${RECORD}`, { method: 'PUT', body: profile });
}
