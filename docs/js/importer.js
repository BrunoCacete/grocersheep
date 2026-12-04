// Importing a shopping list pasted from elsewhere (Notes, Google Keep, WhatsApp, e-mail…).
// parseList turns the text into items with quantities; pickBest ranks the search results
// for one item, most relevant first and then best value.

export const MAX_IMPORT = 40;

// Words that say nothing about the product.
const STOP = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'with', 'in', 'some', 'pack', 'packs', 'bag', 'bags', 'box', 'tin', 'tins', 'bottle', 'bottles', 'jar', 'jars', 'loaf']);
// Sizes are compared through the unit price, not through the words.
const UNIT_WORD = /^(\d+(\.\d+)?)?(g|kg|ml|cl|l|ltr|litres?|liters?|pints?|pt|x|pk|oz|lb)$/;

// "2 milk" is two of milk, but "6 eggs" or "500g mince" describe the product itself.
const KEEP_NUMBER = /^(?:g|kg|ml|cl|l|ltr|litres?|liters?|pints?|pt|pk|pack|packs|eggs?|large|medium|small|free|rolls?|slices?|pieces?|pcs|oz|lb)\b/i;

export function parseList(text) {
  let lines = String(text || '').split(/\r?\n/);
  // A list written on one line: "milk, eggs, bread".
  if (lines.filter((l) => l.trim()).length === 1 && /[,;]/.test(text)) lines = text.split(/[,;]/);

  const items = new Map();
  for (const raw of lines) {
    let s = raw
      .replace(/[☐-☒✓✔✅❌❎⬜□▢◻◽]/g, ' ') // ☐ ☑ ✓ ✅ ⬜ □ …
      .replace(/^\s*(?:[-*•·▪◦–—>+]+|\[\s*[xX✓]?\s*\]|\d{1,2}[.)](?!\d))\s*/, '') // bullets, [ ], "1." numbering
      .replace(/\s+/g, ' ')
      .trim();
    if (!/[a-z]/i.test(s) || /:$/.test(s)) continue; // empty lines and headings like "Shopping:"

    let qty = 1;
    let m;
    if ((m = s.match(/^(\d{1,2})\s*[x×*]\s+(.+)$/i)) || (m = s.match(/^(\d{1,2})[x×*]\s*(\D.*)$/i))) {
      qty = Number(m[1]); s = m[2]; // "2 x milk", "2x milk"
    } else if ((m = s.match(/^(.+?)\s*(?:[x×*]\s*(\d{1,2})|\((\d{1,2})\)|-\s*(\d{1,2}))$/i))) {
      qty = Number(m[2] || m[3] || m[4]); s = m[1]; // "milk x2", "milk (2)", "milk - 2"
    } else if ((m = s.match(/^(\d{1,2})\s+(.+)$/)) && !KEEP_NUMBER.test(m[2])) {
      qty = Number(m[1]); s = m[2]; // "2 milk"
    }
    s = s.replace(/[.:;,]+$/, '').trim();
    if (!/[a-z]/i.test(s)) continue;
    qty = Math.min(99, Math.max(1, qty || 1));

    const key = s.toLowerCase();
    if (items.has(key)) items.get(key).qty = Math.min(99, items.get(key).qty + qty);
    else items.set(key, { query: s.slice(0, 120), qty });
  }
  return [...items.values()].slice(0, MAX_IMPORT);
}

const words = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').split(/[^a-z0-9.]+/)
  .filter((w) => w && !STOP.has(w) && !UNIT_WORD.test(w) && !/^\d/.test(w))
  .map((w) => w.replace(/(ies)$/, 'y').replace(/^([a-z]{3,}?)(?:es|s)$/, '$1'));

// How much of the wanted item the product name covers (0 to 1).
function relevance(queryWords, name) {
  if (!queryWords.length) return 1;
  const have = words(name);
  const hit = queryWords.filter((q) => have.some((h) => h === q || h.startsWith(q) || q.startsWith(h))).length;
  return hit / queryWords.length;
}

// `products` are decorated (they carry effectivePrice, unitValue and unitMeasure).
// Returns { items, exact }: items best-first, and whether the best ones contain every word asked for.
// Items are ordered: the products that best match the words come first, then within those
// the most common measure (e.g. per litre for milk) ordered by unit price, then by price.
export function pickBest(query, products, limit = 8) {
  const q = words(query);
  const scored = products.map((p) => ({ p, score: relevance(q, `${p.name} ${p.packSize || ''}`) }));
  const top = Math.max(0, ...scored.map((s) => s.score));
  const good = top > 0 ? scored.filter((s) => s.score >= top - 0.001) : scored;
  const rest = top > 0 ? scored.filter((s) => s.score < top - 0.001) : [];

  const counts = {};
  for (const { p } of good) if (p.unitMeasure) counts[p.unitMeasure] = (counts[p.unitMeasure] || 0) + 1;
  const main = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || null;
  const rank = (p) => (main && p.unitMeasure === main ? 0 : 1);
  const value = (a, b) => rank(a.p) - rank(b.p)
    || (rank(a.p) === 0 ? a.p.unitValue - b.p.unitValue : 0)
    || a.p.effectivePrice - b.p.effectivePrice;

  good.sort(value);
  rest.sort((a, b) => b.score - a.score || value(a, b));
  return { items: [...good, ...rest].slice(0, limit).map((s) => s.p), exact: top >= 0.999 };
}

// Shops answer an unknown product with loosely related items (a Chilean wine brings back
// "Aberdeen Angus" burgers). Keeps only the products that share words with the search:
// those matching at least half of the words when any do, otherwise the best partial matches.
export function relevantOnly(query, products) {
  const q = words(query);
  if (!q.length) return products;
  const scored = products.map((p) => ({ p, score: relevance(q, `${p.name} ${p.packSize || ''}`) }));
  const top = Math.max(0, ...scored.map((s) => s.score));
  if (top === 0) return [];
  const min = top >= 0.5 ? 0.5 : top;
  return scored.filter((s) => s.score >= min - 0.001).map((s) => s.p);
}
