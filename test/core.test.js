// Run: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { num, parseVideo, parseChannel, verdict, needsChannel } = require('../core.js');

const root = path.join(__dirname, '..');
const DEFAULTS = new Function(fs.readFileSync(path.join(root, 'defaults.js'), 'utf8') + '; return SLOP_DEFAULTS;')();
const S = { ...DEFAULTS };

// Trimmed from real YouTube watch / channel pages (December 2026).
const WATCH = '<title>Some video - YouTube</title>' +
  '"videoDetails":{"videoId":"abcdefghijk","channelId":"UCuAXFkgsw1L7xaCfnd5JJOw","shortDescription":"hello \\"world\\"","isLiveContent":false,"viewCount":"40000"}' +
  '"subscribeButton":{"subscribeButtonRenderer":{"buttonText":{"runs":[{"text":"SUBSCRIBE"}]},"subscribed":false,"enabled":true,"type":"FREE","channelId":"UCuAXFkgsw1L7xaCfnd5JJOw"}}' +
  '"accessibilityText":"like this video along with 1,200 other people"' +
  '"contextualInfo":{"runs":[{"text":"85"}]}' +
  '"subscriberCountText":{"accessibility":{"accessibilityData":{"label":"12.3K subscribers"}},"simpleText":"12.3K subscribers"}';
const CHANNEL_COMBINED = '"accessibilityLabel":"4.56 million subscribers, 445 videos","leadingIcon":{}' +
  '"accessibilityLabel":"2 hours ago" "accessibilityLabel":"5 hours ago" "accessibilityLabel":"3 days ago"';
const CHANNEL_SPLIT = '"accessibilityLabel":"16.2 million subscribers"},{"text":{"content":"313K videos","styleRuns":[]}}' +
  '"accessibilityLabel":"39 minutes ago" "accessibilityLabel":"1 hour ago" "accessibilityLabel":"4 hours ago" "accessibilityLabel":"1 day ago"';

test('num parses YouTube counts', () => {
  assert.equal(num('1,234'), 1234);
  assert.equal(num('4.56M'), 4560000);
  assert.equal(num('4.56 million'), 4560000);
  assert.equal(num('313K'), 313000);
  assert.equal(num('2 thousand'), 2000);
  assert.ok(Number.isNaN(num(undefined)));
  assert.ok(Number.isNaN(num('no digits')));
});

test('parseVideo reads a watch page', () => {
  const v = parseVideo(WATCH);
  assert.equal(v.ok, true);
  assert.equal(v.views, 40000);
  assert.equal(v.likes, 1200);
  assert.equal(v.comments, 85);
  assert.equal(v.subs, 12300);
  assert.equal(v.channelId, 'UCuAXFkgsw1L7xaCfnd5JJOw');
  assert.equal(v.subscribed, false);
  assert.equal(v.live, false);
  assert.equal(v.ai, false);
});

test('parseVideo flags non-watch pages, live videos, subscriptions and AI labels', () => {
  assert.equal(parseVideo('<html>consent</html>').ok, false);
  assert.equal(parseVideo(WATCH.replace('"isLiveContent":false', '"isUpcoming":true')).live, true);
  assert.equal(parseVideo(WATCH.replace('"subscribed":false', '"subscribed":true')).subscribed, true);
  // A subscribed button for some *other* channel doesn't count.
  assert.equal(parseVideo(WATCH + '"subscribed":true,"enabled":true,"type":"FREE","channelId":"UCzzzzzzzzzzzzzzzzzzzzzz"').subscribed, false);
  // Live now is in microformat.liveBroadcastDetails, outside videoDetails.
  assert.equal(parseVideo(WATCH + '"liveBroadcastDetails":{"isLiveNow":true,"startTimestamp":"x"}').live, true);
  assert.equal(parseVideo(WATCH + '"liveBroadcastDetails":{"isLiveNow":false,"startTimestamp":"x"}').live, false);
  assert.equal(parseVideo(WATCH + 'Altered or synthetic content').ai, true);
  assert.equal(parseVideo(WATCH.replace('Some video', 'My AI Generated Story')).ai, true);
  assert.equal(parseVideo(WATCH.replace('hello', 'Made with AI #aiart')).ai, true);
  // Discussing AI is not labelling it.
  assert.equal(parseVideo(WATCH.replace('Some video', 'How AI is changing video editing')).ai, false);
});

test('parseChannel handles both header formats', () => {
  assert.deepEqual(parseChannel(CHANNEL_COMBINED), { ok: true, recent: 2, videos: 445, subs: 4560000 });
  assert.deepEqual(parseChannel(CHANNEL_SPLIT), { ok: true, recent: 3, videos: 313000, subs: 16200000 });
});

const base = { ok: true, ai: false, live: false, views: 40000, likes: 4000, comments: 100, subs: 12300, subscribed: false, channelId: 'UCx' };

test('verdict: core rules', () => {
  assert.equal(verdict(base, S), null);
  assert.equal(verdict({ ...base, ai: true }, S), 'AI-generated');
  assert.equal(verdict({ ...base, views: 500 }, S), 'Too few views (500)');
  assert.match(verdict({ ...base, likes: 400 }, S), /^Low likes \(1\.0%\)$/);
  assert.equal(verdict({ ...base, likes: NaN }, S), 'Likes hidden');
  assert.equal(verdict({ ...base, comments: 10 }, S), 'Few comments (10)');
  assert.equal(verdict({ ...base, views: 200000, likes: 10 }, S), null, '100K+ views are always shown');
  assert.equal(verdict({ ...base, likes: 10, subs: 600000 }, S), null, 'big channels skip ratio rules');
});

test('verdict: content farms', () => {
  assert.match(verdict({ ...base, channel: { recent: 5, videos: 50 } }, S), /uploads in 24h/);
  assert.match(verdict({ ...base, subs: 2000, channel: { recent: 0, videos: 900 } }, S), /small channel/);
  assert.equal(verdict({ ...base, channel: { recent: 5, videos: 50 } }, { ...S, maxUploadsPerDay: 0 }), null, '0 means off, not "everything"');
});

test('verdict: exemptions', () => {
  assert.equal(verdict({ ...base, live: true, views: 0 }, S), null, 'live/upcoming not judged on counts');
  assert.equal(verdict({ ...base, live: true, ai: true }, S), 'AI-generated');
  assert.equal(verdict({ ...base, subscribed: true, views: 50 }, S), null);
  assert.equal(verdict({ ...base, subscribed: true, ai: true }, S), 'AI-generated');
  assert.equal(verdict({ ...base, subscribed: true, views: 50 }, { ...S, trustSubscribed: false }), 'Too few views (50)');
  assert.equal(verdict({ ...base, views: 0 }, { ...S, minViews: 0 }), null, 'no divide-by-zero verdicts');
});

test('needsChannel only when it can change the result', () => {
  assert.equal(needsChannel(base, null, S), true);
  assert.equal(needsChannel({ ...base, views: 500000 }, null, S), false);
  assert.equal(needsChannel(base, 'AI-generated', S), false);
  assert.equal(needsChannel({ ...base, subs: NaN }, 'Low likes (1.0%)', S), true);
  assert.equal(needsChannel({ ...base, subscribed: true }, null, S), false);
});

test('every setting has a popup control', () => {
  const html = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
  for (const k of Object.keys(DEFAULTS)) assert.match(html, new RegExp(`id="${k}"`), `popup.html is missing #${k}`);
});

test('manifest loads core.js before content.js', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const js = m.content_scripts[0].js;
  assert.ok(js.indexOf('defaults.js') < js.indexOf('core.js') && js.indexOf('core.js') < js.indexOf('content.js'));
});

test('hidden likes: microformat likeCount "0" is unknown, not zero', () => {
  const hidden = WATCH.replace('"accessibilityText":"like this video along with 1,200 other people"', '"likeCount":"0"');
  assert.ok(Number.isNaN(parseVideo(hidden).likes));
  assert.equal(verdict(parseVideo(hidden), S), 'Likes hidden');
  assert.equal(parseVideo(WATCH.replace('"accessibilityText":"like this video along with 1,200 other people"', '"likeCount":"19529313"')).likes, 19529313);
});

test('own channel page: only the AI rule applies', () => {
  const ctx = { channelPage: true };
  assert.equal(verdict({ ...base, views: 40 }, S, ctx), null);
  assert.equal(verdict({ ...base, views: 40, ai: true }, S, ctx), 'AI-generated');
  assert.equal(verdict({ ...base, views: 40 }, S, {}), 'Too few views (40)', 'elsewhere it is judged');
  assert.equal(needsChannel(base, null, S, ctx), false);
});

test('verdicts survive the storage round trip (NaN becomes null)', () => {
  const roundTrip = d => JSON.parse(JSON.stringify(d));
  const cases = [
    { ...base, likes: NaN }, { ...base, comments: NaN }, { ...base, subs: NaN },
    { ...base, views: NaN }, { ...base, subs: NaN, channel: { recent: 0, videos: NaN } },
    parseVideo('<title>x</title>"viewCount":"500"')
  ];
  for (const d of cases) {
    const r = roundTrip(d);
    assert.equal(verdict(r, S), verdict(d, S), JSON.stringify(r));
    assert.equal(needsChannel(r, verdict(r, S), S), needsChannel(d, verdict(d, S), S), JSON.stringify(r));
  }
});
