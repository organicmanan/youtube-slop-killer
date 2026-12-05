# Changelog

## 4.0

**Faster and lighter**
- Lazy checking: only cards within about two screens of the viewport are fetched. Before, every card YouTube rendered was fetched, at about 1.5 MB each.
- Results are cached in local extension storage across page loads (videos 6 h, channels 12 h), with a daily prune. Before, the cache was lost on every refresh.
- Requests pause for 30 s when YouTube rate-limits (HTTP 429). Failed or unrecognised pages are no longer cached as permanent "no verdict"; they're retried after a minute.
- The DOM observer is throttled instead of debounced, so constant DOM churn (comments, live chat) can't stall scanning.
- Our own cache writes no longer trigger a full rescan. Only settings changes do.
- Badge redraws are batched to once per frame.

**Fixes**
- Channel page parsing failed on headers that use the combined `"4.56 million subscribers, 445 videos"` label, so the small-channel farm rule and the collab-video subscriber fallback silently never fired there. Both header formats are now handled.
- Setting *Max uploads in 24h* to 0 flagged every small video as a content farm. 0 now means off.
- Live streams and upcoming premieres (0 views) were flagged as "Too few views". Now only the AI rule applies to them.
- YouTube reuses card elements: a card now drops the previous video's blur and label when it shows a new video.
- Clicking a Shorts link now opens the normal player directly, instead of loading the Shorts player first and then redirecting.
- Videos that hide their likes were labelled "Low likes (0.0%)" because YouTube reports `likeCount: "0"` for them. They're now correctly labelled "Likes hidden".
- Browsing a channel's own page (`/@name/videos` etc.) no longer blurs its fresh uploads for low views. You opened that channel yourself, so only the AI rule applies there.
- The badge version comes from the manifest, and its counters reset on navigation.

**New**
- *Trust channels I subscribe to* (on by default): subscribed channels skip every rule except AI.

**Under the hood**
- Parsing and rules moved to `core.js` (pure, no DOM) with a `node --test` suite and GitHub Actions CI.
- Removed the duplicated defaults from `content.js`.
