// Pure logic: page parsing and the rules. No DOM, no chrome.* — so it runs in
// the extension and under `node --test` alike.
(function (root) {
  // Title: phrases creators use to label their own AI content.
  const AI_TITLE = /(\bai[- ]generated\b|\bmade (?:entirely |fully )?(?:with|by|using) ai\b|\bai animation\b|\bai story\b|\bai music\b|\bai cover\b|\bai art\b|#ai\b|#aiart|#aivideo|#aigenerated)/i;
  // Description: only explicit self-labels and hashtags (descriptions often *discuss* AI).
  const AI_DESC = /(\bmade (?:entirely |fully )?(?:with|by|using) ai\b|\b(?:this|the) (?:video|animation|song|music|voice(?:over)?|story) (?:is|was) (?:fully |entirely )?(?:ai[- ]generated|generated (?:with|by) ai)\b|#aigenerated|#aiart|#aivideo|#aianimation|#sora\b|#veo3|#midjourney)/i;

  // "1,234" / "4.56M" / "4.56 million" / "313K" -> number. NaN if unparseable.
  function num(s) {
    if (s == null) return NaN;
    const m = String(s).replace(/,/g, '').match(/([\d.]+)\s*(thousand|million|billion|[KMB])?/i);
    if (!m) return NaN;
    const unit = (m[2] || '').charAt(0).toUpperCase();
    const mult = unit === 'T' ? 1e3 : ({ K: 1e3, M: 1e6, B: 1e9 }[unit] || 1);
    return Math.round(parseFloat(m[1]) * mult);
  }
  const grab = (html, re) => (html.match(re) || [])[1];
  // "Known number". Unknown counts are NaN, but chrome.storage (like JSON)
  // turns NaN into null, and null < 5 is true. Never compare without this.
  const known = x => typeof x === 'number' && Number.isFinite(x);
  const SUBS = /"([\d.,]+\s*(?:[KMB]|thousand|million|billion)?)\s*subscribers/i;

  // Watch page HTML -> video facts. ok=false means the page didn't look like a
  // real watch page (consent wall, error, layout change): treat as unknown.
  // The owner's subscribe button: "subscribed":true,...,"channelId":"<owner>".
  function subscribedTo(html, owner) {
    if (!owner) return false;
    for (const m of html.matchAll(/"subscribed":(true|false)[^{}]{0,200}?"channelId":"(UC[\w-]{22})"/g))
      if (m[2] === owner) return m[1] === 'true';
    return false;
  }

  function parseVideo(html) {
    const channelId = grab(html, /"channelId":"(UC[\w-]{22})"/);
    const title = grab(html, /<title>([^<]*)<\/title>/) || '';
    const desc = grab(html, /"shortDescription":"((?:[^"\\]|\\.)*)"/) || '';
    const viewsRaw = grab(html, /"viewCount":"(\d+)"/);
    // Live / upcoming flags live in videoDetails; scope the check there so a live
    // video in the sidebar recommendations doesn't mark this one as live.
    const vdAt = html.indexOf('"videoDetails":');
    const details = vdAt < 0 ? '' : html.slice(vdAt, vdAt + 15000);
    return {
      ok: viewsRaw != null,
      ai: /altered or synthetic content/i.test(html) || AI_TITLE.test(title) || AI_DESC.test(desc),
      live: /"isUpcoming":true|"isLive":true/.test(details) || /"liveBroadcastDetails":\{"isLiveNow":true/.test(html),
      views: num(viewsRaw),
      likes: num(grab(html, /like this video along with ([\d,]+) other/) || grab(html, /"likeCountIfIndifferentNumber":"(\d+)"/) || grab(html, /"label":"([\d,]+) likes"/) ||
        // microformat.likeCount is "0" when likes are hidden: treat 0 as unknown.
        grab(html, /"likeCount":"?([1-9]\d*)/)),
      comments: num(grab(html, /"commentCount":\{"simpleText":"([^"]+)"/) || grab(html, /"contextualInfo":\{"runs":\[\{"text":"([^"]+)"/) || grab(html, /"commentCount":"?(\d+)/)),
      channelId,
      subscribed: subscribedTo(html, channelId),
      subs: num(grab(html, /"subscriberCountText":\{"accessibility":\{"accessibilityData":\{"label":"([^"]+)"/) || grab(html, /"subscriberCountText":\{[^}]*"simpleText":"([^"]+)"/))
    };
  }

  // Channel /videos page HTML -> uploads in the last 24h, total videos, subs.
  function parseChannel(html) {
    const times = [...html.matchAll(/"(?:accessibilityLabel|simpleText)":"(\d+ (?:second|minute|hour|day|week|month|year)s? ago)"/g)].map(m => m[1]);
    const recent = times.filter(t => /(second|minute|hour)s? ago/i.test(t)).length;
    // Header formats seen: "4.56 million subscribers, 445 videos" and {"content":"313K videos"}.
    const videos = num(grab(html, /(?:"|, )([\d.,]+\s*(?:[KMB]|thousand|million)?)\s*videos"/i));
    const subs = num(grab(html, SUBS));
    return { ok: times.length > 0 || !isNaN(subs), recent, videos, subs };
  }

  // Returns a reason string if the video should be filtered, else null.
  // ctx.channelPage: you're browsing a channel's own pages, which you opened yourself.
  function verdict(d, S, ctx = {}) {
    if (!d) return null;
    if (S.aiFilter && d.ai) return 'AI-generated';
    if (ctx.channelPage) return null;
    // Live and upcoming videos have meaningless counts; only the AI rule applies.
    if (d.live) return null;
    // Channels you subscribe to are yours: only the AI rule applies.
    if (S.trustSubscribed && d.subscribed) return null;
    if (S.minViews > 0 && known(d.views) && d.views < S.minViews) return `Too few views (${d.views})`;
    // Trusted = big established channels: they skip the like, comment and
    // content-farm rules. AI and minimum views still apply.
    const bigChannel = S.farmExemptSubs > 0 && known(d.subs) && d.subs >= S.farmExemptSubs;
    const small = !bigChannel && known(d.views) && d.views > 0 && d.views < S.viewThreshold;
    if (S.likeRule && small) {
      if (!known(d.likes)) return 'Likes hidden';
      if (d.likes < d.views * S.likePercent / 100) return `Low likes (${(d.likes / d.views * 100).toFixed(1)}%)`;
    }
    if (S.commentRule && small && known(d.comments) && d.comments < d.views * S.commentPercent / 100)
      return `Few comments (${d.comments})`;
    // Content-farm rule only for small videos: 100K+ views are always shown unless AI.
    if (S.farmRule && d.channel && small) {
      if (S.maxUploadsPerDay > 0 && d.channel.recent >= S.maxUploadsPerDay) return `Content farm (${d.channel.recent} uploads in 24h)`;
      if (S.farmMaxSubs > 0 && known(d.subs) && d.subs < S.farmMaxSubs && known(d.channel.videos) && d.channel.videos > S.farmMinVideos)
        return `Content farm (${d.channel.videos} videos, small channel)`;
    }
    return null;
  }

  // Whether fetching the channel page could still change the verdict.
  function needsChannel(d, reason, S, ctx = {}) {
    if (!d || !d.channelId || d.channel || d.live || (S.trustSubscribed && d.subscribed) || ctx.channelPage) return false;
    const big = S.farmExemptSubs > 0 && known(d.subs) && d.subs >= S.farmExemptSubs;
    const small = !big && known(d.views) && d.views > 0 && d.views < S.viewThreshold;
    //  - passed so far but could still be a content farm, or
    //  - caught, but the video page had no subscriber count (collab videos),
    //    so it might actually be a trusted channel.
    return (!reason && S.farmRule && small) ||
      (!!reason && reason !== 'AI-generated' && !known(d.subs) && S.farmExemptSubs > 0);
  }

  const api = { num, known, parseVideo, parseChannel, verdict, needsChannel, AI_TITLE, AI_DESC };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SlopCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
