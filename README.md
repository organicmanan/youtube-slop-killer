<p align="center">
  <img src="icons/icon128.png" width="112" alt="YouTube Slop Killer logo">
</p>

<h1 align="center">YouTube Slop Killer</h1>

<p align="center">
  <b>Your feed, minus the garbage.</b><br>
  A tiny browser extension that kills AI-generated videos, fake-engagement uploads, content farms and Shorts before you ever see them.
</p>

<p align="center">
  <img alt="Manifest V3" src="https://img.shields.io/badge/manifest-v3-blue">
  <img alt="No tracking" src="https://img.shields.io/badge/tracking-none-brightgreen">
  <img alt="No build step" src="https://img.shields.io/badge/build-none-lightgrey">
  <a href="https://github.com/organicmanan/youtube-slop-killer/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/organicmanan/youtube-slop-killer/actions/workflows/test.yml/badge.svg"></a>
  <img alt="Works on" src="https://img.shields.io/badge/works%20on-Chrome%20·%20Dia%20·%20Brave%20·%20Edge%20·%20Arc-red">
</p>

---

## The problem

Open YouTube and half of the feed is:

- 🤖 **AI-generated** stories, music, "animations" and voiceovers
- 📉 **Dead uploads** with a few hundred views and nobody who actually liked them
- 🏭 **Content farms** pushing out 5 videos a day from a channel nobody subscribes to
- 📱 **Shorts**, everywhere, all the time

YouTube won't give you a filter for any of this. So this extension does it.

## What it kills

| Rule | What it catches | Default |
|---|---|---|
| **AI-generated** | YouTube's own *"Altered or synthetic content"* label, plus creators who label their own AI content ("AI Generated Story", "AI Animation", `#aiart`, `#sora`, "made with AI"…) | On |
| **Too few views** | Anything under a minimum view count, no matter how good its like ratio looks | 1,000 views |
| **Low likes** | Videos under 100K views where likes are less than **10%** of views (a 40K-view video needs 4K likes) | On |
| **Likes hidden** | Small videos that hide their like count | On |
| **Few comments** | Small videos where comments are under 0.1% of views | On |
| **Content farms** | Channels that uploaded 3+ videos in the last 24 hours, or that have under 10K subscribers but 300+ videos. | On |
| **Shorts** | Shorts shelves, Shorts in feeds and search, the sidebar entry, the channel tab, the filter chip. Any Shorts link opens as a normal video. | On |

Videos with **100K+ views** are always shown (unless they're AI). Popular is popular.

**Channels you subscribe to** are never filtered unless they're AI. A fresh upload from a creator you follow won't get blurred for having 40 views yet. (Toggle in the popup.)

**On a channel's own page** (`youtube.com/@name/videos`), only the AI rule applies. You went there on purpose, so its brand-new uploads aren't blurred for having few views yet.

**Live streams and premieres** aren't judged on views or likes, since those numbers mean nothing until the video has aired. Only the AI rule applies to them.

**Trusted channels:** channels with **500K+ subscribers** (big shows like MasterChef) skip the like, comment and content-farm rules. They're only filtered if they're AI. You can change the threshold in the popup.

## How it looks

Every filtered video is blurred, with the reason it was caught:

```
┌──────────────────────────────┐
│   ░░░░░░░░░░░░░░░░░░░░░░░░   │
│   ░  Hidden: Low likes (2.1%)│
│   ░    [ Show ]  [ Replace ] │
│   ░░░░░░░░░░░░░░░░░░░░░░░░   │
└──────────────────────────────┘
```

- **Show**: you're curious, so it reveals that video.
- **Replace**: swaps a *good* video from further down your feed into that exact spot. Nothing shifts and no gap is left.
- **Replace all**: in the corner badge, cleans the whole page in one click.

Prefer not to see slop at all? Set the mode to **Replace automatically** in the popup.

A small badge in the bottom-left corner shows it's working:

```
Slop Killer 4.0: 34 checked · 27 filtered   [ Replace all (27) ]
```

## Install (2 minutes)

It isn't on the Chrome Web Store yet, so you load it yourself:

1. Clone this repo (or **Code → Download ZIP** and unzip it):
   ```bash
   git clone https://github.com/organicmanan/youtube-slop-killer.git
   ```
2. Open your browser's extensions page:
   - Chrome / Brave / Edge / Arc: `chrome://extensions`
   - Dia: `dia://extensions`
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose this folder.
5. Pin the extension and open YouTube.

**Firefox / Zen:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose `manifest.json`. Firefox removes it when you restart the browser.

> **After editing any file**, click the ↻ reload button on the extension card *and* open a fresh YouTube tab. Refreshing the page alone keeps the old code.

## Settings

Click the extension icon to change anything. Changes apply instantly, with no reload.

- Turn the whole thing on or off
- Blur with Show/Replace buttons, **or** replace automatically
- Turn each rule on or off and change every number (minimum views, like %, comment %, content-farm limits)
- Trust channels you subscribe to on or off
- Block Shorts on or off

## How it works

For each video card **near your screen** (within about two screens of scrolling), the extension:

1. Reads the video's own watch page (views, likes, comments, AI label, channel, whether you're subscribed).
2. Runs your rules. If the video fails one, it's blurred or replaced straight away.
3. Fetches the channel's uploads page only if that could change the result, for example to check whether a video that passed is from a content farm. That page is slow to load, so this step runs last.

**Built to be light on the network.** Each watch page is about 1.5 MB, so:

- **Lazy checking:** YouTube renders many cards you never scroll to. Those are never fetched.
- **Cache across page loads:** results are kept in local extension storage (6 h for videos, 12 h for channels). Refreshing, going back, or seeing the same recommendation again costs no requests. Expired entries are pruned daily.
- **Polite:** at most 6 requests at once. If YouTube answers *429 Too Many Requests*, the extension pauses for 30 s. Failed fetches are retried later and never cached as "clean".

No API key, no server, no build step.

```
youtube-slop-killer/
├── manifest.json   # extension manifest (MV3)
├── defaults.js     # default settings
├── core.js         # pure logic: page parsing + rules (unit-tested, no DOM)
├── content.js      # runs on YouTube: fetching, caching, blur, replace, Shorts blocking
├── popup.html      # settings UI
├── popup.js        # saves settings to browser storage
├── test/           # node --test suite for core.js
└── icons/          # logo (16, 32, 48, 128 px + 512 px for store listings)
```

## Development

The rules and parsers live in `core.js`, which has no DOM or browser dependencies, so they're covered by plain Node tests (Node 18+, nothing to install):

```bash
node --test
```

CI runs the same suite on every push. When YouTube changes its page format, add the new snippet to `test/core.test.js` first, then fix the regex in `core.js`.

## Privacy

- **Nothing leaves your browser.** The only requests go to `youtube.com`, the same pages you'd load by clicking.
- No analytics, no tracking, no accounts.
- Settings and the result cache are stored in your browser's own extension storage.

## Known limits

- **Unlabelled AI slips through.** If a creator doesn't label their AI video and YouTube doesn't either, there's nothing reliable to detect. Videos *about* AI are deliberately not flagged.
- **Ratios are noisy on small videos.** That's why the minimum-views rule exists.
- **YouTube changes its page format** every few months. If the extension suddenly stops catching anything, the patterns in `core.js` probably need updating. Run `node --test` after fixing them.
- **Replace needs a good video further down the page.** On a feed that's almost all slop it falls back to removing the card. Scrolling down loads more good videos to swap in.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No badge in the bottom-left | The extension isn't running. Reload it on the extensions page and open a **new** YouTube tab. |
| Badge shows an old version number | Same: the browser is still on old code. Reload, then open a new tab. |
| A good video got blurred | Click **Show**, then loosen that rule in the popup. The label tells you which rule caught it. |
| Too much still gets through | Raise **Minimum views** or the like %. |
| Changed a setting but a video's verdict looks stale | Verdicts re-run instantly from cache. Counts refresh after 6 h; **Reset to defaults** in the popup also clears the cache. |

## License

[MIT](LICENSE). Take it, fork it, kill more slop.
