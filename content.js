if (typeof SLOP_DEFAULTS === 'undefined') var SLOP_DEFAULTS = { enabled: true, mode: 'blur', aiFilter: true, likeRule: true, viewThreshold: 100000, likePercent: 10, commentRule: true, commentPercent: 0.1, farmRule: true, maxUploadsPerDay: 3, farmMaxSubs: 10000, farmMinVideos: 300, blockShorts: true, minViews: 1000, farmExemptSubs: 500000 };
let S = { ...SLOP_DEFAULTS };
const store = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) || null;
// Title: phrases creators use to label their own AI content.
const AI_TITLE = /(\bai[- ]generated\b|\bmade (?:entirely |fully )?(?:with|by|using) ai\b|\bai animation\b|\bai story\b|\bai music\b|\bai cover\b|\bai art\b|#ai\b|#aiart|#aivideo|#aigenerated)/i;
// Description: only explicit self-labels and hashtags (descriptions often *discuss* AI).
const AI_DESC = /(\bmade (?:entirely |fully )?(?:with|by|using) ai\b|\b(?:this|the) (?:video|animation|song|music|voice(?:over)?|story) (?:is|was) (?:fully |entirely )?(?:ai[- ]generated|generated (?:with|by) ai)\b|#aigenerated|#aiart|#aivideo|#aianimation|#sora\b|#veo3|#midjourney)/i;
const CARD_SEL = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-reel-item-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model';

const videoCache = new Map();   // id -> Promise<data>
const channelCache = new Map(); // channelId -> Promise<data>
let active = 0; const queue = [];
function limited(fn) { return new Promise(res => { queue.push(() => fn().then(res, () => res(null))); pump(); }); }
function pump() { while (active < 6 && queue.length) { active++; queue.shift()().finally(() => { active--; pump(); }); } }

function num(s) {
  if (s == null) return NaN;
  const m = String(s).replace(/,/g, '').match(/([\d.]+)\s*(thousand|million|billion|[KMB])?/i);
  if (!m) return NaN;
  const unit = (m[2] || '').charAt(0).toUpperCase();
  const mult = unit === 'T' ? 1e3 : ({ K: 1e3, M: 1e6, B: 1e9 }[unit] || 1);
  return Math.round(parseFloat(m[1]) * mult);
}
const grab = (html, re) => (html.match(re) || [])[1];

async function fetchVideo(id) {
  const html = await (await fetch(`/watch?v=${id}`, { credentials: 'include' })).text();
  const title = grab(html, /<title>([^<]*)<\/title>/) || '';
  const desc = grab(html, /"shortDescription":"((?:[^"\\]|\\.)*)"/) || '';
  return {
    ai: /altered or synthetic content/i.test(html) || AI_TITLE.test(title) || AI_DESC.test(desc),
    views: num(grab(html, /"viewCount":"(\d+)"/)),
    likes: num(grab(html, /like this video along with ([\d,]+) other/) || grab(html, /"likeCount":"?(\d+)/) || grab(html, /"label":"([\d,]+) likes"/)),
    comments: num(grab(html, /"commentCount":\{"simpleText":"([^"]+)"/) || grab(html, /"contextualInfo":\{"runs":\[\{"text":"([^"]+)"/) || grab(html, /"commentCount":"?(\d+)/)),
    channelId: grab(html, /"channelId":"(UC[\w-]{22})"/),
    subs: num(grab(html, /"subscriberCountText":\{"accessibility":\{"accessibilityData":\{"label":"([^"]+)"/) || grab(html, /"subscriberCountText":\{[^}]*"simpleText":"([^"]+)"/))
  };
}

async function fetchChannel(cid) {
  const html = await (await fetch(`/channel/${cid}/videos`, { credentials: 'include' })).text();
  const times = [...html.matchAll(/"(?:accessibilityLabel|simpleText)":"(\d+ (?:second|minute|hour|day|week|month|year)s? ago)"/g)].map(m => m[1]);
  const recent = times.filter(t => /(second|minute|hour)s? ago/i.test(t)).length;
  const videos = num(grab(html, /"([\d,.]+[KM]?) videos"/));
  // Subscriber count from the channel header (video pages omit it on collab videos).
  const subs = num(grab(html, /"([\d.,]+\s*(?:[KMB]|thousand|million|billion)?)\s*subscribers"/i));
  return { recent, videos, subs };
}

// Video page only; channel data is fetched later, and only if needed.
async function getData(id) { return fetchVideo(id); }

function getChannel(cid) {
  if (!channelCache.has(cid)) channelCache.set(cid, limited(() => fetchChannel(cid)));
  return channelCache.get(cid);
}

// Returns a reason string if the video should be filtered, else null.
function verdict(d) {
  if (!d) return null;
  if (S.aiFilter && d.ai) return 'AI-generated';
  if (S.minViews > 0 && !isNaN(d.views) && d.views < S.minViews) return `Too few views (${d.views})`;
  // Trusted = big established channels (e.g. MasterChef): they skip the
  // like, comment and content-farm rules. AI and minimum views still apply.
  const bigChannel = S.farmExemptSubs > 0 && !isNaN(d.subs) && d.subs >= S.farmExemptSubs;
  const small = !bigChannel && !isNaN(d.views) && d.views < S.viewThreshold;
  if (S.likeRule && small) {
    if (isNaN(d.likes)) return 'Likes hidden';
    if (d.likes < d.views * S.likePercent / 100) return `Low likes (${(d.likes / d.views * 100).toFixed(1)}%)`;
  }
  if (S.commentRule && small && !isNaN(d.comments) && d.comments < d.views * S.commentPercent / 100)
    return `Few comments (${d.comments})`;
  // Content-farm rule only for small videos: 100K+ views are always shown unless AI.
  if (S.farmRule && d.channel && small) {
    if (d.channel.recent >= S.maxUploadsPerDay) return `Content farm (${d.channel.recent} uploads in 24h)`;
    if (!isNaN(d.subs) && d.subs < S.farmMaxSubs && d.channel.videos > S.farmMinVideos)
      return `Content farm (${d.channel.videos} videos, small channel)`;
  }
  return null;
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
const SLOP_VERSION = '3.4';
const checked = new Set(), filtered = new Set();
let badge;
function updateBadge() {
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

function evaluate(card, id) {
  if (!videoCache.has(id)) videoCache.set(id, limited(() => getData(id)));
  videoCache.get(id).then(d => {
    if (card.dataset.slopId !== id) return;
    const reason = verdict(d);
    apply(card, reason);
    if (!d || !d.channelId || d.channel) return;
    const big = S.farmExemptSubs > 0 && !isNaN(d.subs) && d.subs >= S.farmExemptSubs;
    const small = !big && !isNaN(d.views) && d.views < S.viewThreshold;
    // Fetch the channel page (slow) only when it can change the result:
    //  - the video passed so far but could still be a content farm, or
    //  - it was caught but the video page had no subscriber count (collab videos),
    //    so it might actually be a trusted channel.
    const needFarmCheck = !reason && S.farmRule && small;
    const needSubs = reason && reason !== 'AI-generated' && isNaN(d.subs) && S.farmExemptSubs > 0;
    if (needFarmCheck || needSubs) {
      getChannel(d.channelId).then(ch => {
        d.channel = ch;
        if (ch && isNaN(d.subs)) d.subs = ch.subs;
        if (card.dataset.slopId === id) apply(card, verdict(d));
      });
    }
  });
}

function scan(force) {
  document.querySelectorAll(CARD_SEL).forEach(card => {
    if (card.parentElement?.closest(CARD_SEL)) return; // only outermost card
    const id = idFrom(card);
    if (!id) return;
    if (!force && card.dataset.slopId === id) return;
    if (card.dataset.slopId !== id) { delete card.dataset.slopShown; delete card.dataset.slopReplaced; card.style.display = ''; }
    card.dataset.slopId = id;
    evaluate(card, id);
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
window.addEventListener('yt-navigate-finish', applyShorts);
window.addEventListener('popstate', applyShorts);

applyShorts();
updateBadge();
scan(true); // start immediately with defaults
if (store) {
  store.get(SLOP_DEFAULTS, s => { S = s; applyShorts(); scan(true); });
  chrome.storage.onChanged.addListener(() => store.get(SLOP_DEFAULTS, s => { S = s; applyShorts(); scan(true); }));
}
new MutationObserver(() => { clearTimeout(window.__slopT); window.__slopT = setTimeout(() => { scan(false); applyShorts(); }, 300); })
  .observe(document.documentElement, { childList: true, subtree: true });
