// Unit prices on one common scale (GBP per kg, per litre or per item) so that
// different pack sizes can be compared fairly.

const PINT_L = 0.568261;

// Reads a pack size such as "2.272L (4 pints)", "6 x 124g", "500ml", "160 bags", "x12".
// Returns { amount, measure } with measure 'kg' | 'l' | 'each', or null.
export function parsePack(...texts) {
  for (const raw of texts) {
    if (!raw) continue;
    const t = String(raw).toLowerCase().replace(/,/g, '');
    let m;

    if ((m = t.match(/(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l|litres?)\b/))) {
      return toStd(Number(m[1]) * Number(m[2]), m[3]);
    }
    if ((m = t.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l|litres?)\b/))) {
      return toStd(Number(m[1]), m[2]);
    }
    if ((m = t.match(/(\d+(?:\.\d+)?)\s*pints?\b/))) {
      return { amount: Number(m[1]) * PINT_L, measure: 'l' };
    }
    if ((m = t.match(/(\d+)\s*(?:pack|pk|bags|rolls|eggs|pieces|tablets|capsules|washes)\b/))
      || (m = t.match(/\bx\s*(\d+)\b/))
      // "10 Large Free Range Eggs", "6 Mixed Eggs"
      || (m = t.match(/\b(\d+)\s+(?:[a-z.'&-]+\s+){0,4}(?:eggs|rolls|bags|pieces)\b/))) {
      const n = Number(m[1]);
      if (n > 0) return { amount: n, measure: 'each' };
    }
  }
  return null;
}

function toStd(n, unit) {
  if (!(n > 0)) return null;
  switch (unit) {
    case 'kg': return { amount: n, measure: 'kg' };
    case 'g': return { amount: n / 1000, measure: 'kg' };
    case 'l': case 'litre': case 'litres': return { amount: n, measure: 'l' };
    case 'cl': return { amount: n / 100, measure: 'l' };
    case 'ml': return { amount: n / 1000, measure: 'l' };
    default: return null;
  }
}

// Unit price at the shelf price, from a parsed pack size.
export function unitFromPack(price, ...texts) {
  const pack = parsePack(...texts);
  if (!pack || !(price > 0)) return null;
  return { value: price / pack.amount, measure: pack.measure };
}

export function unitText(unit) {
  if (!unit) return null;
  const v = unit.value;
  if (unit.measure === 'each') return v < 1 ? `${(v * 100).toFixed(1)}p each` : `£${v.toFixed(2)} each`;
  return `£${v.toFixed(2)}/${unit.measure === 'l' ? 'litre' : 'kg'}`;
}
