// GrocerSheep — runs entirely in the browser (static hosting, e.g. GitHub Pages).
// Developed by Chlozh Digital.
import { STORES, STORE_IDS, storeOf } from './js/stores.js?v=19';
import { unitText } from './js/units.js?v=19';
import { searchDemo } from './js/demo.js?v=19';
import { canScan, scanBarcode, lookupBarcode } from './js/scanner.js?v=19';
import * as apify from './js/apify.js?v=19';
import { parseList, pickBest, relevantOnly, MAX_IMPORT } from './js/importer.js?v=19';

// ================= Storage helpers =================
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};

const CACHE_MINUTES = 60;
const HISTORY_MAX = 20; // searches kept
const HISTORY_SHOWN = 8; // searches shown under the search box
const emptyProfile = () => ({ cards: {}, list: [], history: [], updatedAt: 0 });

// ================= State =================
const state = {
  auth: LS.get('gs_auth', null), // { token, username }
  kvId: LS.get('gs_kv', null), // Apify key-value store id used for sync
  profile: { ...emptyProfile(), ...LS.get('gs_profile', {}) }, // { cards, list, history, updatedAt }
  stores: LS.get('gs_stores', null),
  sort: LS.get('gs_sort', 'price'), // 'price' | 'unit'
  raw: [], // products as returned by the price source
  provider: 'demo',
  selected: new Set(),
  tab: 'all',
  lastQuery: '',
  sync: 'idle', // idle | syncing | ok | offline | error
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gbp = (n) => '£' + Number(n).toFixed(2);
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), Math.max(2600, msg.length * 60));
}

// ================= Profile (cards + list) and sync =================
const hasCard = (store) => !!state.profile.cards[store];
// Live prices come from the price server when there is one, otherwise from the user's Apify token.
const hasLive = () => apify.hasServer || !!state.auth;

// Effective price: the member price when the user has that shop's card.
function effectiveOf(p) {
  return hasCard(p.store) && p.loyaltyPrice != null && p.loyaltyPrice < p.price ? p.loyaltyPrice : p.price;
}

function saveProfile() {
  state.profile.updatedAt = Date.now();
  LS.set('gs_profile', state.profile);
  updateListCount();
  schedulePush();
}

let pushTimer;
function schedulePush() {
  if (!state.auth) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushProfile, 600);
}

function setSync(s) {
  state.sync = s;
  renderSyncStatus();
}

async function ensureKv() {
  if (!state.kvId) {
    state.kvId = await apify.openStore(state.auth.token);
    LS.set('gs_kv', state.kvId);
  }
  return state.kvId;
}

async function pushProfile() {
  if (!state.auth) return;
  setSync('syncing');
  try {
    await apify.saveProfile(state.auth.token, await ensureKv(), state.profile);
    setSync('ok');
  } catch (e) {
    handleApifyError(e);
  }
}

// Pull the synced copy. `merge` is used the first time a device connects, so nothing
// saved on this device before connecting is lost; afterwards the newest copy wins.
async function pullProfile({ merge = false } = {}) {
  if (!state.auth) return;
  setSync('syncing');
  try {
    const remote = await apify.loadProfile(state.auth.token, await ensureKv());
    const local = state.profile;
    if (remote && merge) {
      const list = [...(remote.list || [])];
      for (const item of local.list) {
        const same = list.find((i) => i.id === item.id);
        if (same) same.qty = Math.min(99, Math.max(same.qty, item.qty));
        else list.push(item);
      }
      const history = mergeHistory(remote.history, local.history);
      state.profile = { cards: { ...(remote.cards || {}), ...local.cards }, list, history, updatedAt: Date.now() };
      LS.set('gs_profile', state.profile);
      await apify.saveProfile(state.auth.token, state.kvId, state.profile);
    } else if (remote && (remote.updatedAt || 0) > (local.updatedAt || 0)) {
      state.profile = { ...emptyProfile(), ...remote };
      LS.set('gs_profile', state.profile);
    } else if (!remote || (local.updatedAt || 0) > (remote.updatedAt || 0)) {
      await apify.saveProfile(state.auth.token, state.kvId, state.profile);
    }
    setSync('ok');
    updateListCount();
    rerenderCurrent();
  } catch (e) {
    handleApifyError(e);
  }
}

function handleApifyError(e) {
  if (e.auth) {
    setSync('error');
    toast(e.message);
  } else {
    setSync(e.offline ? 'offline' : 'error');
  }
}

// ================= Router =================
function currentView() {
  const v = (location.hash.replace('#/', '') || 'search').split('?')[0];
  return ['search', 'list', 'account'].includes(v) ? v : 'search';
}

function route() {
  const view = currentView();
  $$('.view').forEach((v) => v.classList.toggle('hidden', v.id !== 'view-' + view));
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === view));
  $('#add-bar').classList.toggle('hidden', view !== 'search' || state.selected.size === 0);
  rerenderCurrent();
  if (view === 'search' && !matchMedia('(pointer: coarse)').matches) setTimeout(() => $('#q').focus(), 0);
}

function rerenderCurrent() {
  const view = currentView();
  if (view === 'list') renderList();
  if (view === 'account') renderAccount();
  if (view === 'search') {
    renderHistory();
    if (state.raw.length) renderResults();
  }
}

// ================= Search history =================
// Kept in the profile, so it syncs between devices like the list and cards.
// Repeating a search within the hour uses the saved results and costs nothing.
const historyKey = (q) => q.trim().toLowerCase();

function mergeHistory(...lists) {
  const seen = new Map();
  for (const h of lists.flat()) {
    if (!h || !h.q) continue;
    const k = historyKey(h.q);
    if (!seen.has(k) || seen.get(k).at < h.at) seen.set(k, h);
  }
  return [...seen.values()].sort((a, b) => b.at - a.at).slice(0, HISTORY_MAX);
}

function rememberSearch(q) {
  const history = state.profile.history || [];
  const k = historyKey(q);
  state.profile.history = [{ q, at: Date.now() }, ...history.filter((h) => historyKey(h.q) !== k)].slice(0, HISTORY_MAX);
  saveProfile();
  renderHistory();
}

function forgetSearch(q) {
  const k = historyKey(q);
  state.profile.history = (state.profile.history || []).filter((h) => historyKey(h.q) !== k);
  saveProfile();
  renderHistory();
}

function renderHistory() {
  const box = $('#history');
  const items = (state.profile.history || []).slice(0, HISTORY_SHOWN);
  box.classList.remove('hidden');
  $('#history-clear').classList.toggle('hidden', !items.length);
  if (!items.length) {
    $('#history-items').innerHTML = '<p class="history-empty">Your searches will appear here, so you can repeat them with one tap.</p>';
    return;
  }
  $('#history-items').innerHTML = items.map((h) => `
    <span class="hist-chip">
      <button type="button" class="hist-q" data-q="${esc(h.q)}" title="Search again for “${esc(h.q)}”">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>
        ${esc(h.q)}
      </button>
      <button type="button" class="hist-x" data-remove="${esc(h.q)}" aria-label="Remove “${esc(h.q)}” from history">×</button>
    </span>`).join('');
}

// ================= Search =================
function renderStoreFilters() {
  const box = $('#store-filters');
  box.innerHTML = STORES.map((s) => `
    <button type="button" class="chip" style="--c:${s.color}" data-store="${s.id}" aria-pressed="${state.stores.includes(s.id)}">
      <span class="dot"></span>${esc(s.name)}
    </button>`).join('');
  box.onclick = (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const id = chip.dataset.store;
    const on = state.stores.includes(id);
    if (on && state.stores.length === 1) return toast('Keep at least one supermarket selected');
    state.stores = on ? state.stores.filter((x) => x !== id) : [...state.stores, id];
    LS.set('gs_stores', state.stores);
    chip.setAttribute('aria-pressed', String(!on));
    if (state.lastQuery) search(state.lastQuery);
  };
}

// Live results are also cached on the device for an hour, so repeating a search is instant.
function cacheGet(key) {
  const c = LS.get('gs_cache', {});
  const hit = c[key];
  return hit && Date.now() - hit.t < CACHE_MINUTES * 60000 ? hit.data : null;
}
function cacheSet(key, data) {
  const c = LS.get('gs_cache', {});
  c[key] = { t: Date.now(), data };
  const keys = Object.keys(c).sort((a, b) => c[b].t - c[a].t);
  for (const k of keys.slice(60)) delete c[k];
  LS.set('gs_cache', c);
}

// Live prices for one search, from the hour-long cache when possible.
// `perStore` is smaller for list imports (only the best match is needed, so it costs less);
// a full search already in the cache is reused by an import too.
async function fetchLive(q, stores, perStore = apify.MAX_PER_STORE) {
  const base = `${q.trim().toLowerCase()}|${[...stores].sort().join(',')}`;
  const key = perStore === apify.MAX_PER_STORE ? base : `${base}|${perStore}`;
  const hit = cacheGet(base) || cacheGet(key);
  if (hit) return hit;
  const products = await apify.searchLive(state.auth && state.auth.token, q, stores, perStore);
  cacheSet(key, products);
  return products;
}

async function search(q) {
  rememberSearch(q);
  state.lastQuery = q;
  state.selected.clear();
  $('#results').innerHTML = '';
  $('#results-head').classList.add('hidden');
  $('#sort-note').classList.add('hidden');
  $('#provider-note').classList.add('hidden');
  $('#card-hint').classList.add('hidden');
  const empty = $('#results-empty');
  empty.classList.remove('hidden');
  empty.innerHTML = `<div class="spinner"></div>${hasLive() ? 'Checking the supermarkets… (this can take up to a minute)' : 'Searching…'}`;
  updateAddBar();

  const stores = [...state.stores];
  let warning = null;
  let products = null;
  let provider = 'demo';
  state.unrelated = 0;
  if (hasLive()) {
    try {
      const live = await fetchLive(q, stores);
      products = relevantOnly(q, live);
      state.unrelated = live.length - products.length;
      provider = 'apify';
    } catch (e) {
      warning = `${e.message} Showing demo prices instead.`;
    }
  }
  if (!products) products = await searchDemo(q, stores);
  if (q !== state.lastQuery) return; // a newer search has started

  state.raw = products;
  state.provider = provider;
  const note = $('#provider-note');
  if (warning || provider === 'demo') {
    note.innerHTML = warning
      ? esc(warning)
      : 'Demo mode: prices shown are examples. <a href="#/account">Connect your Apify account</a> to get live prices.';
    note.classList.remove('hidden');
  }
  renderResults();
}

// Adds the price the user would actually pay, and the matching unit price.
function decorate(p) {
  const effectivePrice = effectiveOf(p);
  const unit = p.unit && p.price > 0 ? { value: p.unit.value * (effectivePrice / p.price), measure: p.unit.measure } : null;
  return {
    ...p,
    hasCard: hasCard(p.store),
    loyaltyApplies: effectivePrice < p.price,
    effectivePrice,
    unitValue: unit ? unit.value : null,
    unitMeasure: unit ? unit.measure : null,
    unitPrice: unitText(unit),
    cardName: storeOf(p.store).cardName,
  };
}

const MEASURE_LABEL = { kg: 'per kg', l: 'per litre', each: 'per item' };

// Orders results for the chosen sort. For unit price, products can only be compared on the
// same measure, so the most common measure comes first (e.g. per litre for milk) and the
// rest follow in their own groups, with items lacking a unit price at the end.
function sortedResults() {
  const r = state.raw.map(decorate);
  const byPrice = (a, b) => a.effectivePrice - b.effectivePrice || a.price - b.price;
  if (state.sort !== 'unit') return { items: r.sort(byPrice), main: null, others: 0 };

  const counts = {};
  for (const p of r) if (p.unitMeasure) counts[p.unitMeasure] = (counts[p.unitMeasure] || 0) + 1;
  const order = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  const rank = (p) => (p.unitMeasure ? order.indexOf(p.unitMeasure) : order.length);
  r.sort((a, b) => rank(a) - rank(b) || (a.unitValue ?? 0) - (b.unitValue ?? 0) || byPrice(a, b));
  const main = order[0] || null;
  return { items: r, main, others: r.filter((p) => p.unitMeasure !== main).length };
}

function renderSortControls(info) {
  $$('[data-sort]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sort === state.sort)));
  const note = $('#sort-note');
  if (state.sort === 'unit' && info.main) {
    note.textContent = `Compared ${MEASURE_LABEL[info.main]}, using the price you'd pay.`
      + (info.others ? ` ${plural(info.others, 'product')} measured differently ${info.others === 1 ? 'is' : 'are'} listed at the end.` : '');
    note.classList.remove('hidden');
  } else if (state.sort === 'unit') {
    note.textContent = 'No unit prices available for these products, so they are sorted by price.';
    note.classList.remove('hidden');
  } else note.classList.add('hidden');
}

let shown = []; // results in display order (decorated)

function renderResults() {
  const list = $('#results');
  const empty = $('#results-empty');
  const info = sortedResults();
  const r = info.items;
  shown = r;
  if (!r.length) {
    list.innerHTML = '';
    $('#results-head').classList.add('hidden');
    $('#sort-note').classList.add('hidden');
    empty.classList.remove('hidden');
    empty.innerHTML = state.unrelated
      ? `<span class="big">🐑</span>None of the supermarkets seem to sell “${esc(state.lastQuery)}” online. They only suggested unrelated products. Try a shorter or more general name, e.g. <i>Chilean red wine</i>.`
      : `<span class="big">🐑</span>We couldn't find “${esc(state.lastQuery)}”. Try another term, e.g. <i>milk</i>, <i>eggs</i> or <i>bread</i>.`;
    return;
  }
  empty.classList.add('hidden');
  $('#results-head').classList.remove('hidden');
  renderSortControls(info);
  const unitMode = state.sort === 'unit' && !!info.main;
  $('#results-title').textContent = `${plural(r.length, 'result')} for “${state.lastQuery}”`;

  // Card hint: member prices available at shops where no card is saved.
  const missing = [...new Set(r.filter((p) => p.loyaltyPrice != null && p.loyaltyPrice < p.price && !p.hasCard).map((p) => p.store))];
  const hint = $('#card-hint');
  if (missing.length) {
    const names = missing.map((s) => storeOf(s).cardName).join(', ');
    hint.innerHTML = `Member prices are available with ${esc(names)}. <a href="#/account">Add your card</a> to see them applied.`;
    hint.classList.remove('hidden');
  } else hint.classList.add('hidden');

  const inList = new Set(state.profile.list.map((i) => i.id));
  list.innerHTML = r.map((p, idx) => {
    const s = storeOf(p.store);
    const sel = state.selected.has(p.id);
    let priceExtra = '';
    if (p.loyaltyApplies) {
      priceExtra = `<div class="price-old">${gbp(p.price)}</div><div class="price-card">with ${esc(p.cardName)}</div>`;
    } else if (p.loyaltyPrice != null && p.loyaltyPrice < p.price) {
      priceExtra = `<div class="price-card locked">${gbp(p.loyaltyPrice)} with ${esc(p.cardName)}</div>`;
    } else if (p.wasPrice) {
      priceExtra = `<div class="price-old">Was ${gbp(p.wasPrice)}</div>`;
    }
    const promo = p.promotionText && !p.loyaltyPrice ? `<span class="promo">${esc(p.promotionText)}</span>` : '';
    return `
      <li class="item ${sel ? 'selected' : ''} ${inList.has(p.id) ? 'in-list' : ''}" data-id="${esc(p.id)}">
        <input type="checkbox" ${sel ? 'checked' : ''} aria-label="Select ${esc(p.name)}">
        <div class="thumb">${thumb(p)}</div>
        <div class="info">
          <div class="name">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener" class="name-link">${esc(p.name)}</a>` : esc(p.name)}</div>
          <div class="meta">
            <span class="store-tag" style="--c:${s.color}">${esc(s.name)}</span>
            ${idx === 0 ? `<span class="rank">${unitMode ? 'Best value' : 'Cheapest'}</span>` : ''}
            ${p.packSize ? `<span>${esc(p.packSize)}</span>` : ''}
            ${promo}
            ${inList.has(p.id) ? '<span class="in-list-tag">✓ On your list</span>' : ''}
          </div>
        </div>
        <div class="price-col">
          <div class="price">${gbp(p.effectivePrice)}</div>
          ${p.unitPrice ? `<div class="price-unit ${unitMode && p.unitMeasure === info.main ? 'focus' : ''}">${esc(p.unitPrice)}</div>` : ''}
          ${priceExtra}
        </div>
      </li>`;
  }).join('');
  syncSelectAll();
  updateAddBar();
}

function thumb(p) {
  if (p.imageUrl) return `<img src="${esc(p.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  return `<span aria-hidden="true">${esc(p.emoji || '🛒')}</span>`;
}

function toggleSelect(id, on) {
  if (on) state.selected.add(id); else state.selected.delete(id);
  const li = $(`.item[data-id="${CSS.escape(id)}"]`);
  if (li) { li.classList.toggle('selected', on); $('input', li).checked = on; }
  syncSelectAll();
  updateAddBar();
}

function syncSelectAll() {
  const all = $('#select-all');
  all.checked = shown.length > 0 && state.selected.size === shown.length;
  all.indeterminate = state.selected.size > 0 && !all.checked;
}

function updateAddBar() {
  const n = state.selected.size;
  $('#add-bar').classList.toggle('hidden', n === 0 || currentView() !== 'search');
  if (!n) return;
  const total = shown.filter((p) => state.selected.has(p.id)).reduce((s, p) => s + p.effectivePrice, 0);
  $('#add-summary').textContent = `${n} selected · ${gbp(total)}`;
}

function addSelectedToList() {
  const chosen = shown.filter((p) => state.selected.has(p.id));
  const list = state.profile.list;
  let added = 0;
  for (const p of chosen) {
    const existing = list.find((i) => i.id === p.id);
    if (existing) { existing.qty = Math.min(99, existing.qty + 1); existing.checked = false; continue; }
    list.push({
      id: p.id, store: p.store, name: p.name, packSize: p.packSize, price: p.price,
      loyaltyPrice: p.loyaltyPrice, wasPrice: p.wasPrice, promotionText: p.promotionText,
      imageUrl: p.imageUrl, url: p.url, emoji: p.emoji,
      qty: 1, checked: false, addedAt: new Date().toISOString(),
    });
    added++;
  }
  saveProfile();
  state.selected.clear();
  renderResults();
  toast(added === chosen.length ? `${plural(added, 'item')} added to your list` : `List updated (${plural(chosen.length, 'item')})`);
}

// ================= List =================
function updateListCount() {
  const n = state.profile.list.filter((i) => !i.checked).length;
  const b = $('#list-count');
  b.textContent = n;
  b.classList.toggle('hidden', n === 0);
}

// The list as plain text for WhatsApp, SMS or e-mail: grouped by shop, with prices.
// Follows the shop tab that is open; items already ticked are left out unless all are.
function listText() {
  const all = state.profile.list.filter((i) => state.tab === 'all' || i.store === state.tab);
  const items = all.some((i) => !i.checked) ? all.filter((i) => !i.checked) : all;
  const lines = ['🐑 My shopping list'];
  let total = 0;
  for (const s of STORES) {
    const group = items.filter((i) => i.store === s.id);
    if (!group.length) continue;
    lines.push('', `🛒 ${s.name}`);
    for (const i of group) {
      const cost = effectiveOf(i) * i.qty;
      total += cost;
      const pack = i.packSize && !i.name.includes(i.packSize) ? ` ${i.packSize}` : '';
      lines.push(`• ${i.qty > 1 ? `${i.qty} × ` : ''}${i.name}${pack} — ${gbp(cost)}`);
    }
  }
  lines.push('', `Total: ${gbp(total)}`, '', 'Made with GrocerSheep · https://grocersheep.chlozh.com');
  return lines.join('\n');
}

async function shareList() {
  if (!state.profile.list.length) return toast('Your list is empty');
  const text = listText();
  if (navigator.share) {
    try {
      await navigator.share({ title: 'My shopping list', text });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // the user closed the share sheet
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('List copied. Paste it into WhatsApp, a message or an e-mail.');
  } catch {
    window.prompt('Copy your list:', text);
  }
}

function renderList() {
  const items = state.profile.list;
  const stores = STORES.filter((s) => items.some((i) => i.store === s.id));
  if (state.tab !== 'all' && !stores.some((s) => s.id === state.tab)) state.tab = 'all';

  const tabs = $('#store-tabs');
  tabs.innerHTML = [
    `<button class="store-tab ${state.tab === 'all' ? 'active' : ''}" data-tab="all" role="tab">All <span class="count">${items.length}</span></button>`,
    ...stores.map((s) => `
      <button class="store-tab ${state.tab === s.id ? 'active' : ''}" data-tab="${s.id}" style="--c:${s.color}" role="tab">
        ${esc(s.name)} <span class="count">${items.filter((i) => i.store === s.id).length}</span>
      </button>`),
  ].join('');
  tabs.classList.toggle('hidden', !items.length);

  $('#list-guest-note').classList.toggle('hidden', !!state.auth || apify.hasServer || !items.length);
  $('.list-actions').classList.toggle('hidden', !items.length);

  const body = $('#list-body');
  if (!items.length) {
    body.innerHTML = `<div class="empty"><span class="big">🧺</span>Your list is empty.<br><a href="#/search">Search for products</a> and pick the cheapest ones,<br>or <button type="button" class="link-btn inline" data-open-import>import a list you already have</button>.</div>`;
    $('#list-totals').classList.add('hidden');
    return;
  }

  const visible = state.tab === 'all' ? stores : stores.filter((s) => s.id === state.tab);
  body.innerHTML = visible.map((s) => {
    const group = items.filter((i) => i.store === s.id);
    const sub = group.reduce((t, i) => t + effectiveOf(i) * i.qty, 0);
    return `
      <section class="store-group">
        <h3><span class="store-tag" style="--c:${s.color}">${esc(s.name)}</span><span class="subtotal">${gbp(sub)}</span></h3>
        ${group.map(listItemHtml).join('')}
      </section>`;
  }).join('');

  const scope = state.tab === 'all' ? items : items.filter((i) => i.store === state.tab);
  const total = scope.reduce((t, i) => t + effectiveOf(i) * i.qty, 0);
  const shelf = scope.reduce((t, i) => t + i.price * i.qty, 0);
  const remaining = scope.filter((i) => !i.checked).reduce((t, i) => t + effectiveOf(i) * i.qty, 0);
  const savings = shelf - total;
  const missingCardSavings = scope
    .filter((i) => !hasCard(i.store) && i.loyaltyPrice != null && i.loyaltyPrice < i.price)
    .reduce((t, i) => t + (i.price - i.loyaltyPrice) * i.qty, 0);

  $('#list-totals').classList.remove('hidden');
  $('#list-totals').innerHTML = `
    <div class="row"><span>Items</span><span>${scope.reduce((t, i) => t + i.qty, 0)}</span></div>
    ${savings > 0.001 ? `<div class="row"><span>Loyalty card savings</span><span class="save">−${gbp(savings)}</span></div>` : ''}
    ${missingCardSavings > 0.001 ? `<div class="row muted"><span>You could save more with other cards</span><span>${gbp(missingCardSavings)}</span></div>` : ''}
    <div class="row"><span>Still to buy</span><span>${gbp(remaining)}</span></div>
    <div class="row grand"><span>Total${state.tab === 'all' ? '' : ' at ' + esc(storeOf(state.tab).name)}</span><span>${gbp(total)}</span></div>`;
}

function listItemHtml(i) {
  const eff = effectiveOf(i);
  const card = eff < i.price;
  return `
    <div class="list-item ${i.checked ? 'done' : ''}" data-id="${esc(i.id)}">
      <input type="checkbox" data-act="check" ${i.checked ? 'checked' : ''} aria-label="Mark ${esc(i.name)} as bought">
      <div class="thumb">${thumb(i)}</div>
      <div class="info">
        <div class="name">${esc(i.name)}</div>
        <div class="meta">
          ${i.packSize ? `<span>${esc(i.packSize)}</span>` : ''}
          <span>${gbp(eff)} each</span>
          ${card ? '<span class="promo">Member price</span>' : ''}
          ${!card && i.loyaltyPrice != null && i.loyaltyPrice < i.price ? `<span class="price-card locked">${gbp(i.loyaltyPrice)} with ${esc(storeOf(i.store).cardName)}</span>` : ''}
        </div>
      </div>
      <div class="qty">
        <button data-act="dec" aria-label="Decrease quantity">−</button>
        <span>${i.qty}</span>
        <button data-act="inc" aria-label="Increase quantity">+</button>
      </div>
      <div class="line-total">
        <div class="price">${gbp(eff * i.qty)}</div>
      </div>
      <button class="icon-btn" data-act="remove" aria-label="Remove ${esc(i.name)}">
        <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>`;
}

// ================= Import a list =================
// Paste a list from Notes, Keep, WhatsApp…; each line is searched in the selected shops and the
// best-value match is proposed. Nothing is added until the person confirms.
const IMPORT_PER_STORE = 5;
const IMPORT_PARALLEL = 3;
const imp = { rows: [], running: false, stopped: false, run: 0 };

function openImport() {
  imp.rows = [];
  imp.stopped = false;
  $('#import').classList.remove('hidden');
  document.body.classList.add('modal-open');
  showImportStep('paste');
  updateImportSummary();
  if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => $('#import-text').focus(), 50);
}

function closeImport() {
  imp.run++; // results still on their way are ignored
  imp.running = false;
  $('#import').classList.add('hidden');
  document.body.classList.remove('modal-open');
}

function showImportStep(step) {
  $('#import-step-paste').classList.toggle('hidden', step !== 'paste');
  $('#import-step-review').classList.toggle('hidden', step !== 'review');
}

function updateImportSummary() {
  const items = parseList($('#import-text').value);
  const n = items.length;
  $('#import-go').disabled = !n;
  $('#import-go').textContent = n ? `Find best prices for ${plural(n, 'item')}` : 'Find best prices';
  const cost = n * (0.0025 * IMPORT_PER_STORE * state.stores.length + 0.01);
  $('#import-summary').innerHTML = !n
    ? `Up to ${MAX_IMPORT} items, one per line.`
    : apify.hasServer
      ? `${plural(n, 'item')} found.`
    : state.auth
      ? `${plural(n, 'item')} found. Checking them costs about $${cost.toFixed(2)} on Apify (items searched in the last hour are free).`
      : `${plural(n, 'item')} found. <strong>Demo mode:</strong> prices will be examples. <a href="#/account" data-close-import>Connect Apify</a> for live prices.`;
}

async function startImport() {
  const items = parseList($('#import-text').value);
  if (!items.length) return;
  const stores = [...state.stores];
  imp.rows = items.map((it, i) => ({ ...it, i, status: 'waiting', options: [], pick: 0, include: true }));
  imp.stopped = false;
  imp.running = true;
  const run = ++imp.run;
  showImportStep('review');
  renderImport();

  let next = 0;
  let authFailed = false;
  const worker = async () => {
    while (!imp.stopped && !authFailed && next < imp.rows.length && run === imp.run) {
      const row = imp.rows[next++];
      await searchImportRow(row, stores, run).catch((e) => {
        if (e.auth && !authFailed) { authFailed = true; toast(e.message); }
      });
    }
  };
  await Promise.all(Array.from({ length: IMPORT_PARALLEL }, worker));
  if (run !== imp.run) return;
  for (const r of imp.rows) if (r.status === 'waiting') r.status = 'skipped';
  imp.running = false;
  renderImport();
}

async function searchImportRow(row, stores, run) {
  row.status = 'searching';
  renderImport();
  try {
    const products = hasLive()
      ? await fetchLive(row.query, stores, IMPORT_PER_STORE)
      : await searchDemo(row.query, stores);
    if (run !== imp.run) return;
    const best = pickBest(row.query, products.map(decorate));
    row.options = best.items;
    row.pick = 0;
    row.partial = !best.exact;
    row.status = row.options.length ? 'done' : 'none';
    row.include = row.options.length > 0 && best.exact; // a loose match is only added if ticked
  } catch (e) {
    if (run !== imp.run) return;
    row.status = 'error';
    row.error = e.message;
    row.include = false;
    if (e.auth) throw e;
  } finally {
    if (run === imp.run) renderImport();
  }
}

function optionText(p) {
  const pack = p.packSize && !p.name.includes(p.packSize) ? ` ${p.packSize}` : '';
  return `${gbp(p.effectivePrice)} · ${storeOf(p.store).name} · ${p.name}${pack}${p.unitPrice ? ` (${p.unitPrice})` : ''}`;
}

function renderImport() {
  const rows = imp.rows;
  const done = rows.filter((r) => !['waiting', 'searching'].includes(r.status)).length;
  const chosen = rows.filter((r) => r.status === 'done' && r.include);
  const total = chosen.reduce((t, r) => t + r.options[r.pick].effectivePrice * r.qty, 0);

  $('#import-title').textContent = imp.running ? `Finding the best prices… ${done} of ${rows.length}` : 'Check your list';
  $('#import-progress').style.setProperty('--p', rows.length ? done / rows.length : 0);
  $('#import-progress').classList.toggle('hidden', !imp.running);
  $('#import-hint').textContent = imp.running
    ? 'Keep the app open while it checks the shops. You can look through the items that are ready.'
    : 'We picked the best value for each item. Change any you don’t want, or untick to skip it.';
  $('#import-stop').classList.toggle('hidden', !imp.running);
  $('#import-back').classList.toggle('hidden', imp.running);
  $('#import-add').disabled = imp.running || !chosen.length;
  $('#import-add').textContent = chosen.length ? `Add ${plural(chosen.length, 'item')} · ${gbp(total)}` : 'Add to list';

  $('#import-rows').innerHTML = rows.map((r) => {
    const head = `
      <div class="imp-head">
        <input type="checkbox" data-imp="include" data-i="${r.i}" ${r.include ? 'checked' : ''} ${r.status === 'done' ? '' : 'disabled'} aria-label="Include ${esc(r.query)}">
        <span class="imp-q">${esc(r.query)}</span>
        <label class="imp-qty">Qty <input type="number" inputmode="numeric" min="1" max="99" value="${r.qty}" data-imp="qty" data-i="${r.i}"></label>
      </div>`;
    let body;
    if (r.status === 'waiting') body = '<p class="imp-status">Waiting…</p>';
    else if (r.status === 'searching') body = '<p class="imp-status"><span class="spinner small"></span>Checking the shops…</p>';
    else if (r.status === 'skipped') body = '<p class="imp-status">Not checked (stopped).</p>';
    else if (r.status === 'none') body = '<p class="imp-status warn">Nothing found. Try searching for it with other words.</p>';
    else if (r.status === 'error') body = `<p class="imp-status warn">${esc(r.error)} <button type="button" class="link-btn" data-imp="retry" data-i="${r.i}">Try again</button></p>`;
    else {
      const p = r.options[r.pick];
      body = `
        <div class="imp-pick" style="--c:${storeOf(p.store).color}">
          <div class="thumb">${thumb(p)}</div>
          <select data-imp="pick" data-i="${r.i}" aria-label="Product for ${esc(r.query)}">
            ${r.options.map((o, k) => `<option value="${k}" ${k === r.pick ? 'selected' : ''}>${esc(optionText(o))}</option>`).join('')}
          </select>
        </div>${r.partial ? '<p class="imp-status warn">Closest match only. Check it before ticking.</p>' : ''}`;
    }
    return `<li class="imp-row ${r.status}${r.include ? '' : ' off'}">${head}${body}</li>`;
  }).join('');
}

function addImportToList() {
  const list = state.profile.list;
  let n = 0;
  for (const r of imp.rows) {
    if (r.status !== 'done' || !r.include) continue;
    const p = r.options[r.pick];
    const existing = list.find((i) => i.id === p.id);
    if (existing) {
      existing.qty = Math.min(99, existing.qty + r.qty);
      existing.checked = false;
    } else {
      list.push({
        id: p.id, store: p.store, name: p.name, packSize: p.packSize, price: p.price,
        loyaltyPrice: p.loyaltyPrice, wasPrice: p.wasPrice, promotionText: p.promotionText,
        imageUrl: p.imageUrl, url: p.url, emoji: p.emoji,
        qty: r.qty, checked: false, addedAt: new Date().toISOString(),
      });
    }
    n++;
  }
  saveProfile();
  closeImport();
  $('#import-text').value = '';
  renderList();
  toast(`${plural(n, 'item')} added to your list`);
}

function bindImport() {
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-import]')) return openImport();
    const close = e.target.closest('[data-close-import]');
    if (!close) return;
    if (imp.running && !confirm('Stop checking and close? The items checked so far will be lost.')) {
      e.preventDefault();
      return;
    }
    closeImport();
  });
  $('#import-text').addEventListener('input', updateImportSummary);
  $('#import-go').addEventListener('click', startImport);
  $('#import-stop').addEventListener('click', () => {
    imp.stopped = true;
    toast('Stopping after the items being checked now');
  });
  $('#import-back').addEventListener('click', () => {
    imp.run++;
    showImportStep('paste');
    updateImportSummary();
  });
  $('#import-add').addEventListener('click', addImportToList);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#import').classList.contains('hidden') && !imp.running) closeImport();
  });

  const rows = $('#import-rows');
  rows.addEventListener('change', (e) => {
    const el = e.target.closest('[data-imp]');
    if (!el) return;
    const r = imp.rows[Number(el.dataset.i)];
    if (el.dataset.imp === 'include') r.include = el.checked;
    if (el.dataset.imp === 'pick') r.pick = Number(el.value);
    if (el.dataset.imp === 'qty') r.qty = Math.min(99, Math.max(1, Math.round(Number(el.value)) || 1));
    renderImport();
  });
  rows.addEventListener('click', (e) => {
    const el = e.target.closest('[data-imp="retry"]');
    if (!el) return;
    const r = imp.rows[Number(el.dataset.i)];
    const run = imp.run;
    imp.running = true;
    searchImportRow(r, [...state.stores], run)
      .catch((err) => toast(err.message))
      .finally(() => {
        if (run !== imp.run) return;
        imp.running = imp.rows.some((x) => x.status === 'searching');
        renderImport();
      });
  });
}

// ================= Account =================
function renderSyncStatus() {
  const el = $('#sync-status');
  if (!el) return;
  const text = {
    idle: 'Connected',
    syncing: 'Syncing…',
    ok: '<span class="sync-ok">✓ Cards and list in sync</span>',
    offline: "Offline — changes are saved on this device and will sync when you're back online",
    error: "Couldn't sync just now — changes are saved on this device",
  }[state.sync];
  el.innerHTML = text;
}

function renderAccount() {
  const connected = !!state.auth;
  if (apify.hasServer) {
    $('#connect-intro').textContent = 'Not needed to use GrocerSheep. Only if you have your own Apify account: connect it to keep your loyalty cards, shopping list and recent searches in step between your phone and computer. Your token stays on this device only.';
  }
  if (connected) $('#sync-box').open = true;
  $('#connect-box').classList.toggle('hidden', connected);
  $('#connected-box').classList.toggle('hidden', !connected);
  if (connected) {
    $('#connected-name').textContent = `Connected as ${state.auth.username}`;
    renderSyncStatus();
  }
  $('#cards').innerHTML = STORES.filter((s) => s.cardName).map((s) => {
    const num = state.profile.cards[s.id];
    return `
      <div class="loyalty" style="--c:${s.color}" data-store="${s.id}">
        <div class="band">${esc(s.cardName)} <small>${esc(s.name)}</small></div>
        <div class="body">
          ${num ? `
            <div class="saved">
              <span class="num">•••• ${esc(String(num).slice(-4))}</span>
              <button class="btn ghost small danger" data-act="remove-card">Remove</button>
            </div>` : `
            <form data-act="add-card">
              <input name="number" inputmode="numeric" placeholder="Card number" aria-label="${esc(s.cardName)} number" required>
              <button class="btn primary small">Save</button>
            </form>
            <p class="err"></p>`}
        </div>
      </div>`;
  }).join('');
}

// ================= Events =================
function bindEvents() {
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pullProfile();
  });
  window.addEventListener('online', () => pullProfile());

  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#q').value.trim();
    if (q) { $('#q').blur(); search(q); }
  });

  if (canScan()) {
    $('#scan-btn').classList.remove('hidden');
    $('#scan-btn').addEventListener('click', startScan);
  }

  $('#history-items').addEventListener('click', (e) => {
    const remove = e.target.closest('[data-remove]');
    if (remove) return forgetSearch(remove.dataset.remove);
    const again = e.target.closest('[data-q]');
    if (again) {
      $('#q').value = again.dataset.q;
      search(again.dataset.q);
    }
  });
  $('#history-clear').addEventListener('click', () => {
    state.profile.history = [];
    saveProfile();
    renderHistory();
    toast('Search history cleared');
  });

  $('#results').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const li = e.target.closest('.item');
    if (!li) return;
    const id = li.dataset.id;
    const on = e.target.matches('input[type=checkbox]') ? e.target.checked : !state.selected.has(id);
    toggleSelect(id, on);
  });

  $('#select-all').addEventListener('change', (e) => {
    shown.forEach((p) => (e.target.checked ? state.selected.add(p.id) : state.selected.delete(p.id)));
    renderResults();
  });

  $('#add-btn').addEventListener('click', addSelectedToList);

  $$('[data-sort]').forEach((b) => b.addEventListener('click', () => {
    if (state.sort === b.dataset.sort) return;
    state.sort = b.dataset.sort;
    LS.set('gs_sort', state.sort);
    renderResults();
  }));

  $('#store-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (!t) return;
    state.tab = t.dataset.tab;
    renderList();
  });

  $('#list-body').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const row = e.target.closest('.list-item');
    if (!act || !row) return;
    const p = state.profile;
    const item = p.list.find((i) => i.id === row.dataset.id);
    if (!item) return;
    if (act === 'check') item.checked = e.target.checked;
    if (act === 'inc') item.qty = Math.min(99, item.qty + 1);
    if (act === 'dec') {
      if (item.qty > 1) item.qty--; else p.list = p.list.filter((i) => i !== item);
    }
    if (act === 'remove') p.list = p.list.filter((i) => i !== item);
    saveProfile();
    renderList();
  });

  $('#share-list').addEventListener('click', shareList);

  $('#clear-checked').addEventListener('click', () => {
    const n = state.profile.list.filter((i) => i.checked).length;
    if (!n) return toast('No items are ticked as bought');
    state.profile.list = state.profile.list.filter((i) => !i.checked);
    saveProfile(); renderList();
    toast(`${plural(n, 'item')} removed`);
  });

  $('#clear-all').addEventListener('click', () => {
    if (!confirm('Clear your whole shopping list?')) return;
    state.profile.list = [];
    saveProfile(); renderList();
  });

  $('#connect-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = String(new FormData(e.target).get('token') || '').trim();
    const btn = $('#connect-submit');
    const err = $('#connect-error');
    err.textContent = '';
    if (!token) { err.textContent = 'Please paste your Apify API token.'; return; }
    btn.disabled = true;
    btn.textContent = 'Connecting…';
    try {
      const username = await apify.verifyToken(token);
      if (!username) throw new Error('That token was not recognised by Apify.');
      state.auth = { token, username };
      LS.set('gs_auth', state.auth);
      state.kvId = null;
      LS.del('gs_kv');
      e.target.reset();
      renderAccount();
      await pullProfile({ merge: true });
      toast(`Connected as ${username}`);
      if (state.lastQuery) search(state.lastQuery);
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Connect';
    }
  });

  $('#disconnect').addEventListener('click', () => {
    if (!confirm('Disconnect your Apify account from this device? Your cards and list stay saved in your Apify account.')) return;
    state.auth = null;
    state.kvId = null;
    LS.del('gs_auth');
    LS.del('gs_kv');
    LS.del('gs_cache');
    state.profile = emptyProfile();
    LS.set('gs_profile', state.profile);
    updateListCount();
    renderAccount();
    toast('Disconnected');
  });

  $('#cards').addEventListener('submit', (e) => {
    e.preventDefault();
    const box = e.target.closest('.loyalty');
    const store = storeOf(box.dataset.store);
    const number = String(new FormData(e.target).get('number') || '').replace(/[\s-]/g, '');
    if (!/^\d{8,19}$/.test(number)) {
      $('.err', box).textContent = `Please enter a valid ${store.cardName} number (8–19 digits).`;
      return;
    }
    state.profile.cards = { ...state.profile.cards, [store.id]: number };
    saveProfile();
    renderAccount();
    toast(`${store.cardName} saved`);
  });

  $('#cards').addEventListener('click', (e) => {
    if (e.target.dataset.act !== 'remove-card') return;
    const store = storeOf(e.target.closest('.loyalty').dataset.store);
    if (!confirm(`Remove your ${store.cardName}?`)) return;
    const cards = { ...state.profile.cards };
    delete cards[store.id];
    state.profile.cards = cards;
    saveProfile();
    renderAccount();
  });
}

// ================= Barcode scanning =================
// Camera → barcode → product name (Open Food Facts) → normal search across the shops.
let scanning = false;
async function startScan() {
  if (scanning) return;
  scanning = true;
  try {
    const code = await scanBarcode({
      overlay: $('#scanner'), video: $('#scanner-video'),
      status: $('#scanner-status'), cancel: $('#scanner-cancel'),
    });
    if (!code) return;
    toast('Barcode read. Looking up the product…');
    const product = await lookupBarcode(code);
    if (!product) {
      toast(`Product ${code} isn't in the database. Type its name instead.`);
      $('#q').value = '';
      $('#q').focus();
      return;
    }
    $('#q').value = product.query;
    toast(`Found: ${product.name}`);
    search(product.query);
  } catch (e) {
    toast(e.message);
  } finally {
    scanning = false;
  }
}

// ================= Start-up =================
// The opening animation runs on CSS alone; this lets a tap skip it and removes it when done.
function setupSplash() {
  const splash = $('#splash');
  if (!splash) return;
  splash.addEventListener('click', () => splash.classList.add('skip'));
  splash.addEventListener('animationend', (e) => {
    if (e.target === splash && e.animationName === 'splash-out') splash.remove();
  });
}

function init() {
  setupSplash();
  const year = document.getElementById("copyright-year");
  if (year) year.textContent = new Date().getFullYear();
  state.stores = (state.stores || STORE_IDS).filter((s) => STORE_IDS.includes(s));
  if (!state.stores.length) state.stores = [...STORE_IDS];
  // A supermarket added in an update is switched on once for people who had saved a selection.
  const seen = LS.get('gs_stores_seen', ['tesco', 'sainsburys', 'asda', 'morrisons']);
  const added = STORE_IDS.filter((s) => !seen.includes(s) && !state.stores.includes(s));
  if (added.length) {
    state.stores.push(...added);
    LS.set('gs_stores', state.stores);
  }
  LS.set('gs_stores_seen', STORE_IDS);
  bindEvents();
  bindImport();
  renderStoreFilters();
  updateListCount();
  route();
  pullProfile();
}

init();

// Makes the app installable ("Add to Home Screen") and quick to open in the shop.
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* the app still works without it */ });
}
