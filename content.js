const { parseVideo, parseChannel, verdict, needsChannel, known } = SlopCore;
let S = { ...SLOP_DEFAULTS };
const store = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) || null;
const local = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) || null;
const CARD_SEL = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-reel-item-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model';

// ---- Network: max 6 requests at once, pause on rate limiting ----------------
let active = 0, pausedUntil = 0; const queue = [];
function limited(fn) { return new Promise(res => { queue.push(() => fn().then(res, () => res(null))); pump(); }); }
function pump() {
  const wait = pausedUntil - Date.now();
  if (wait > 0) { setTimeout(pump, wait); return; }
  while (active < 6 && queue.length) { active++; queue.shift()().finally(() => { active--; pump(); }); }
}
async function getHtml(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (res.status === 429) { pausedUntil = Date.now() + 30000; throw new Error('rate limited'); }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// ---- Cache: in memory per tab, plus chrome.storage.local across page loads ---
// Watch pages are ~1.5 MB each, so never fetching the same video twice in a few
// hours is the single biggest saving. Failures are never cached.
const CACHE_V = 'sk5';                         // bump when parsed fields change
const TTL = { v: 6 * 3600e3, c: 12 * 3600e3 }; // video 6h, channel 12h
const mem = new Map();                         // key -> Promise<data|null>
const fails = new Map();                       // key -> failed attempts this tab
let pendingWrites = {}, writeT;
function persist(key, d) {
  if (!local) return;
  pendingWrites[`${CACHE_V}:${key}`] = { t: Date.now(), d };
  clearTimeout(writeT);
  writeT = setTimeout(() => { const w = pendingWrites; pendingWrites = {}; local.set(w, () => void chrome.runtime.lastError); }, 1500); // ignore quota errors
}
function fromDisk(key, kind) {
  if (!local) return Promise.resolve(null);
  const k = `${CACHE_V}:${key}`;
  return new Promise(res => local.get(k, o => {
    const e = o && o[k];
    res(e && Date.now() - e.t < TTL[kind] ? e.d : null);
  }));
}
function cached(kind, id, url, parse) {
  const key = `${kind}:${id}`;
  if (!mem.has(key)) {
    const p = fromDisk(key, kind).then(hit => hit || limited(async () => {
      const d = parse(await getHtml(url));
      if (!d.ok) throw new Error('unrecognised page');
      persist(key, d);
      return d;
    })).then(d => {
      // Retry a failure after 1 min, at most 3 tries per tab; then leave it unjudged.
      if (!d) { const n = (fails.get(key) || 0) + 1; fails.set(key, n); if (n < 3) setTimeout(() => mem.delete(key), 60000); }
      return d;
    });
    mem.set(key, p);
  }
  return mem.get(key);
}
const getVideo = id => cached('v', id, `/watch?v=${id}`, parseVideo).then(d => d && { ...d });
const getChannel = cid => cached('c', cid, `/channel/${cid}/videos`, parseChannel);

// Drop expired cache entries, at most once a day.
function pruneCache() {
  if (!local) return;
  local.get(null, all => {
    if (Date.now() - (all.skPruned || 0) < 86400e3) return;
    const dead = Object.keys(all).filter(k => k.startsWith('sk') && k !== 'skPruned' &&
      (!k.startsWith(CACHE_V + ':') || Date.now() - all[k].t > TTL[k.split(':')[1]]));
    local.remove(dead, () => local.set({ skPruned: Date.now() }));
  });
}

const style = document.createElement('style');
style.textContent = `
.slop-blur { position: relative !important; }
.slop-blur img, .slop-blur video { filter: blur(18px) grayscale(1) !important; }
.slop-blur :is(h3, #details, #metadata, #meta, yt-lockup-metadata-view-model, .yt-lockup-metadata-view-model, #channel-name, #avatar-link) { filter: blur(6px) !important; opacity: .55 !important; }
.slop-blur a, .slop-blur button:not(.slop-btn) { pointer-events: none !important; }
.slop-label { position:absolute; inset:0; z-index:10; display:flex; flex-direction:column; gap:8px; align-items:center; justify-content:center;
  text-align:center; padding:8px; font:600 13px Roboto,Arial,sans-serif; color:#fff; pointer-events:auto !important; }
.slop-label .slop-reason { background:rgba(0,0,0,.75); padding:6px 10px; border-radius:8px; }
.slop-btns { display:flex; gap:8px; }
.slop-btn { all:unset; cursor:pointer; pointer-events:auto !important; font:600 12px Roboto,Arial,sans-serif; color:#fff;
  background:rgba(0,0,0,.75); border:1px solid rgba(255,255,255,.35); padding:5px 12px; border-radius:16px; }
.slop-btn:hover { background:#000; border-color:#fff; }
.slop-btn.slop-replace { background:#cc0000; border-color:#cc0000; }
.slop-btn.slop-replace:hover { background:#e00; }
/* Block Shorts: shelves, Shorts cards, sidebar entries, Shorts chips */
html.slop-noshorts :is(ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], grid-shelf-view-model, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-reel-item-renderer),
html.slop-noshorts ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts], grid-shelf-view-model, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2),
html.slop-noshorts :is(ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, yt-lockup-view-model):has(a[href^="/shorts/"]),
html.slop-noshorts :is(ytd-guide-entry-renderer, ytd-mini-guide-entry-renderer):has(a[title="Shorts"], a[href="/shorts"], a[href^="/shorts/"]),
html.slop-noshorts yt-tab-shape[tab-title="Shorts"] { display: none !important; }`;
document.documentElement.appendChild(style);

function clearCard(card) {
  card.style.display = '';
  card.classList.remove('slop-blur');
  card.querySelector(':scope > .slop-label')?.remove();
}

// Small status badge so it's obvious the filter is running.
const SLOP_VERSION = (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.().version) || '';
const checked = new Set(), filtered = new Set();
let badge, badgeQueued = false;
// Batched: many cards resolve at once, the badge redraws once per frame.
function updateBadge() {
  if (badgeQueued) return;
  badgeQueued = true;
  requestAnimationFrame(() => { badgeQueued = false; drawBadge(); });
}
function drawBadge() {
  if (!badge) {
    badge = document.createElement('div');
    badge.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;background:rgba(0,0,0,.8);color:#fff;font:600 12px Roboto,Arial,sans-serif;padding:6px 10px;border-radius:8px;pointer-events:auto;display:flex;align-items:center';
    document.documentElement.appendChild(badge);
  }
  const blurred = document.querySelectorAll('.slop-blur').length;
  badge.replaceChildren();
  badge.append(`Slop Killer ${SLOP_VERSION}${S.enabled ? '' : ' (off)'}: ${checked.size} checked · ${filtered.size} filtered`);
  if (blurred) {
    const b = document.createElement('button');
    b.className = 'slop-btn slop-replace';
    b.style.marginLeft = '10px';
    b.textContent = `Replace all (${blurred})`;
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); document.querySelectorAll('.slop-blur').forEach(replaceCard); });
    badge.appendChild(b);
  }
}

// Remove the card so the next video in the feed moves up into its place.
function hideCard(card) {
  card.dataset.slopReplaced = '1';
  clearCard(card);
  card.style.display = 'none';
}
// Replace = swap: move a good video from further down the feed into this exact
// spot, so nothing else shifts and no gap is left. Takes the furthest-down good
// card (usually off-screen) so the visible layout stays put.
function replaceCard(card) {
  const parent = card.parentElement;
  const good = parent && [...parent.children].filter(c =>
    c !== card && c.dataset.slopOk === '1' && !c.classList.contains('slop-blur') &&
    getComputedStyle(c).display !== 'none' &&
    (card.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)
  ).pop();
  hideCard(card);
  if (good) parent.insertBefore(good, card);
  requestMore();
  updateBadge();
}

// After removing cards, nudge YouTube to load more if the end of the feed is close,
// so the next good videos fill the space instead of leaving the page short.
let moreT;
function requestMore() {
  clearTimeout(moreT);
  moreT = setTimeout(() => {
    const cont = document.querySelector('ytd-continuation-item-renderer');
    if (cont && cont.getBoundingClientRect().top < innerHeight * 2) {
      window.dispatchEvent(new Event('scroll'));
      document.dispatchEvent(new Event('scroll'));
    }
  }, 400);
}

function apply(card, reason) {
  const vid = card.dataset.slopId;
  checked.add(vid);
  if (reason && S.enabled) filtered.add(vid); else filtered.delete(vid);
  updateBadge();
  clearCard(card);
  card.dataset.slopOk = reason ? '' : '1'; // marks good videos that can fill a replaced spot
  if (!S.enabled || !reason || card.dataset.slopShown === '1') return;
  if (S.mode === 'hide' || card.dataset.slopReplaced === '1') { card.style.display = 'none'; requestMore(); return; }
  card.classList.add('slop-blur');
  // Built with createElement: YouTube's Trusted Types policy blocks innerHTML.
  const lbl = document.createElement('div');
  lbl.className = 'slop-label';
  // Bubble phase (not capture), so clicks reach the Show/Replace buttons first.
  lbl.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
  const why = document.createElement('div');
  why.className = 'slop-reason';
  why.textContent = `Hidden: ${reason}`;
  const btns = document.createElement('div');
  btns.className = 'slop-btns';
  const show = document.createElement('button');
  show.className = 'slop-btn';
  show.textContent = 'Show';
  show.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); card.dataset.slopShown = '1'; clearCard(card); updateBadge(); }, true);
  const repl = document.createElement('button');
  repl.className = 'slop-btn slop-replace';
  repl.textContent = 'Replace';
  repl.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); replaceCard(card); }, true);
  btns.append(show, repl);
  lbl.append(why, btns);
  card.appendChild(lbl);
  updateBadge();
}

function idFrom(card) {
  const a = card.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]');
  const h = a?.getAttribute('href') || '';
  return (h.match(/[?&]v=([\w-]{11})/) || h.match(/\/shorts\/([\w-]{11})/) || [])[1] || null;
}

// On a channel's own pages (/@name, /channel/UC…, /c/…, /user/…) you chose to be
// there: only the AI rule applies. (The canonical URL can't identify the channel
// after in-app navigation, so this goes by path.)
const pageCtx = () => ({ channelPage: /^\/(@|channel\/|c\/|user\/)/.test(location.pathname) });

function evaluate(card, id) {
  card.dataset.slopEval = id;
  getVideo(id).then(d => {
    if (card.dataset.slopId !== id) return;
    if (!d) { setTimeout(() => { if (card.dataset.slopEval === id) delete card.dataset.slopEval; }, 61000); return; } // failed: re-observed after the retry delay
    const ctx = pageCtx();
    const reason = verdict(d, S, ctx);
    apply(card, reason);
    // The channel page is another ~1.4 MB: fetch it only when it can change the result.
    if (!needsChannel(d, reason, S, ctx)) return;
    getChannel(d.channelId).then(ch => {
      d.channel = ch;
      if (ch && !known(d.subs)) d.subs = ch.subs;
      if (card.dataset.slopId === id) apply(card, verdict(d, S, pageCtx()));
    });
  });
}

// Lazy: only fetch cards within ~2 screens of the viewport. YouTube pre-renders
// far more cards than you ever scroll to, and each one costs a 1.5 MB page.
const nearView = new IntersectionObserver(entries => entries.forEach(e => {
  if (!e.isIntersecting) return;
  const card = e.target, id = card.dataset.slopId;
  nearView.unobserve(card);
  if (id && card.dataset.slopEval !== id) evaluate(card, id);
}), { rootMargin: '1500px 0px' });

function scan(force) {
  document.querySelectorAll(CARD_SEL).forEach(card => {
    if (card.parentElement?.closest(CARD_SEL)) return; // only outermost card
    const id = idFrom(card);
    if (!id) return;
    if (card.dataset.slopId !== id) {
      // YouTube recycles card elements: wipe the previous video's verdict.
      delete card.dataset.slopShown; delete card.dataset.slopReplaced; delete card.dataset.slopEval; delete card.dataset.slopOk;
      clearCard(card);
      card.dataset.slopId = id;
    } else if (card.dataset.slopEval === id) {
      if (force) evaluate(card, id); // settings changed: re-judge from cache
      return;
    }
    nearView.observe(card);
  });
}

// Shorts: hide everywhere via CSS, and open any Shorts link as a normal video instead.
function applyShorts() {
  const on = !!(S.enabled && S.blockShorts);
  document.documentElement.classList.toggle('slop-noshorts', on);
  // The "Shorts" filter chip has no distinguishing attribute, so match it by its text.
  document.querySelectorAll('yt-chip-cloud-chip-renderer, chip-view-model').forEach(chip => {
    if (/^\s*Shorts\s*$/.test(chip.textContent)) chip.style.display = on ? 'none' : '';
  });
  const m = location.pathname.match(/^\/shorts\/([\w-]{11})/);
  if (S.enabled && S.blockShorts && m) location.replace(`/watch?v=${m[1]}`);
}
// Open Shorts links as normal videos before the Shorts player ever loads.
document.addEventListener('click', e => {
  if (!(S.enabled && S.blockShorts) || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.('a[href*="/shorts/"]');
  const m = a && a.getAttribute('href').match(/\/shorts\/([\w-]{11})/);
  if (!m) return;
  e.preventDefault(); e.stopImmediatePropagation();
  location.assign(`/watch?v=${m[1]}`);
}, true);
// New page: reset counters and re-judge every card (the page context may differ).
window.addEventListener('yt-navigate-finish', () => { checked.clear(); filtered.clear(); applyShorts(); scan(true); updateBadge(); });
window.addEventListener('popstate', applyShorts);

applyShorts();
updateBadge();
scan(true); // start immediately with defaults
if (store) {
  store.get(SLOP_DEFAULTS, s => { S = s; applyShorts(); scan(true); });
  // Only settings changes (sync), not our own cache writes (local).
  chrome.storage.onChanged.addListener((_, area) => { if (area === 'sync') store.get(SLOP_DEFAULTS, s => { S = s; applyShorts(); scan(true); }); });
}
setTimeout(pruneCache, 10000);
// Throttled, not debounced: YouTube mutates the DOM constantly (comments, live
// chat), and a pure debounce could postpone scanning indefinitely.
let scanT = null;
new MutationObserver(() => {
  if (scanT) return;
  scanT = setTimeout(() => { scanT = null; scan(false); applyShorts(); }, 250);
}).observe(document.documentElement, { childList: true, subtree: true });
