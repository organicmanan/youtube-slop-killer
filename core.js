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
  const SUBS = /"([\d.,]+\s*(?:[KMB]|thousand|million|billion)?)\s*subscribers/i;

  // Watch page HTML -> video facts. ok=false means the page didn't look like a
  // real watch page (consent wall, error, layout change): treat as unknown.
  function parseVideo(html) {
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
      live: /"isUpcoming":true|"isLive":true|"isLiveNow":true/.test(details),
      views: num(viewsRaw),
      likes: num(grab(html, /like this video along with ([\d,]+) other/) || grab(html, /"likeCount":"?(\d+)/) || grab(html, /"likeCountIfIndifferentNumber":"(\d+)"/) || grab(html, /"label":"([\d,]+) likes"/)),
      comments: num(grab(html, /"commentCount":\{"simpleText":"([^"]+)"/) || grab(html, /"contextualInfo":\{"runs":\[\{"text":"([^"]+)"/) || grab(html, /"commentCount":"?(\d+)/)),
      channelId: grab(html, /"channelId":"(UC[\w-]{22})"/),
      // First subscribe button on the page is the video owner's.
      subscribed: grab(html, /"subscribed":(true|false)/) === 'true',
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
  function verdict(d, S) {
    if (!d) return null;
    if (S.aiFilter && d.ai) return 'AI-generated';
    // Live and upcoming videos have meaningless counts; only the AI rule applies.
    if (d.live) return null;
    // Channels you subscribe to are yours: only the AI rule applies.
    if (S.trustSubscribed && d.subscribed) return null;
    if (S.minViews > 0 && !isNaN(d.views) && d.views < S.minViews) return `Too few views (${d.views})`;
    // Trusted = big established channels: they skip the like, comment and
    // content-farm rules. AI and minimum views still apply.
    const bigChannel = S.farmExemptSubs > 0 && !isNaN(d.subs) && d.subs >= S.farmExemptSubs;
    const small = !bigChannel && !isNaN(d.views) && d.views > 0 && d.views < S.viewThreshold;
    if (S.likeRule && small) {
      if (isNaN(d.likes)) return 'Likes hidden';
      if (d.likes < d.views * S.likePercent / 100) return `Low likes (${(d.likes / d.views * 100).toFixed(1)}%)`;
    }
    if (S.commentRule && small && !isNaN(d.comments) && d.comments < d.views * S.commentPercent / 100)
      return `Few comments (${d.comments})`;
    // Content-farm rule only for small videos: 100K+ views are always shown unless AI.
    if (S.farmRule && d.channel && small) {
      if (S.maxUploadsPerDay > 0 && d.channel.recent >= S.maxUploadsPerDay) return `Content farm (${d.channel.recent} uploads in 24h)`;
      if (S.farmMaxSubs > 0 && !isNaN(d.subs) && d.subs < S.farmMaxSubs && d.channel.videos > S.farmMinVideos)
        return `Content farm (${d.channel.videos} videos, small channel)`;
    }
    return null;
  }

  // Whether fetching the channel page could still change the verdict.
  function needsChannel(d, reason, S) {
    if (!d || !d.channelId || d.channel || d.live || (S.trustSubscribed && d.subscribed)) return false;
    const big = S.farmExemptSubs > 0 && !isNaN(d.subs) && d.subs >= S.farmExemptSubs;
    const small = !big && !isNaN(d.views) && d.views > 0 && d.views < S.viewThreshold;
    //  - passed so far but could still be a content farm, or
    //  - caught, but the video page had no subscriber count (collab videos),
    //    so it might actually be a trusted channel.
    return (!reason && S.farmRule && small) ||
      (!!reason && reason !== 'AI-generated' && isNaN(d.subs) && S.farmExemptSubs > 0);
  }

  const api = { num, parseVideo, parseChannel, verdict, needsChannel, AI_TITLE, AI_DESC };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SlopCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
