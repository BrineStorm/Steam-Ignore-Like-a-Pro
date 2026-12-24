<div align="center">

<img src="assets/icons/icon128.png" alt="Steam Ignore Like a Pro icon" width="128" />

# Steam Ignore Like a Pro

### Ignore Steam games with a gesture, a hotkey, or let the queue helpers do it for you.

**Works on any Steam Store page.**

[![Chrome Web Store version](https://img.shields.io/chrome-web-store/v/odammmlfgeicckclecklaidnogfibanj?style=flat-square&color=4285f4)](https://chromewebstore.google.com/detail/odammmlfgeicckclecklaidnogfibanj)
[![Firefox Add-ons version](https://img.shields.io/amo/v/steam-ignore-like-a-pro?style=flat-square&color=ff7139)](https://addons.mozilla.org/firefox/addon/steam-ignore-like-a-pro/)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue?style=flat-square)](LICENSE)

<a href="https://chromewebstore.google.com/detail/odammmlfgeicckclecklaidnogfibanj"><img src="assets/badges/chrome.png" alt="Chrome Web Store" height="54" /></a>
&nbsp;
<a href="https://addons.mozilla.org/firefox/addon/steam-ignore-like-a-pro/"><img src="assets/badges/firefox.svg" alt="Get the Add-on" height="54" /></a>

**[Website](https://steamignorelikeapro.com) · [Changelog](CHANGELOG.md)**

[What it does](#what-it-does) · [AI filter](#ai-filter) · [Automation helpers](#automation-helpers) · [Privacy](#privacy) · [Install](#install) · [FAQ](#faq)

<br />

<img src="assets/demo.gif" alt="Extension Demo" width="600" />

</div>

---

A browser extension that lets you ignore Steam games straight from the storefront. **Steam Ignore Like a Pro** turns ignoring into a single gesture or hotkey, available on every Steam Store page.

Steam's native ignore is missing from many widgets and requires multiple clicks. Steam also lacks an "Already Played" feature outside of the game's full store page, and offers no way to automate ignoring during feed browsing. This extension adds all of that.

## What it does

Hold the right mouse button <img src="docs/readme/mouse-right.svg" alt="right mouse button" height="24" /> over any game capsule and draw a gesture:

| | Gesture | Result |
|---|---|---|
| **Ignore** | <img src="docs/readme/mouse-right.svg" alt="right mouse button" height="24" /> + swipe right | A red badge ![IGNORED](https://img.shields.io/badge/IGNORED-red) on each appearance of the game on the page, and Steam is asked to **ignore** the title. |
| **Already Played** | <img src="docs/readme/mouse-right.svg" alt="right mouse button" height="24" /> + swipe left | For games you played on other platforms. A blue badge ![IGNORED](https://img.shields.io/badge/IGNORED-blue), and Steam stops suggesting the title while **keeping** your recommendations relevant. |
| **Un-ignore** | <img src="docs/readme/mouse-right.svg" alt="right mouse button" height="24" /> + circle (either direction) or quick zigzag, or just click the IGNORED badge | The badge comes off and Steam un-ignores the game. This is applied as a real rollback. |

You can freely switch any of them to hold <kbd>Ctrl</kbd>, <kbd>Shift</kbd> or <kbd>Alt</kbd> + <img src="docs/readme/mouse-left.svg" alt="left mouse button" height="24" /> click, or to draw a circle, instead of swiping.

The same ignore gesture works on a bundle's capsule. Swipe over it once more to confirm, and every game and DLC in the bundle goes to the ignore queue.

Ignoring a game also ignores its DLCs, and un-ignoring it brings them back. Games marked Already Played keep their DLCs. A switch in the settings turns this off.

A button next to a developer's or publisher's link on a game page ignores that creator on Steam, and so does a swipe over the link. The undo menu rolls creators back as well.

The gestures work the same way in the Steam desktop client.

<img src="assets/demo-steam-client.gif" alt="Demo in the Steam desktop client" width="600" />

## AI filter

The AI tab in the extension's panel has a slider of filter levels for AI games.

- **Low** (default) - AI games get an AI flag across the store, and the flag says how the game uses AI when that is known, such as translation only or AI inside the game. An AI game's own page shows the developers' AI disclosure near the top. A game stays in the AI lists after its developer removes the disclosure, and the flag's tooltip on its page says so.
- **Medium** - The covers of AI games are blurred too.
- **High** - AI games you see on a store page go to the ignore queue with a short animation. Games in your library and on your wishlist are skipped. Pick the animation from a tomato, an emoji of your choice, a red swipe and more, or turn it off. The Classic Discovery Queue helper also ignores every game whose Steam page has an AI Generated Content Disclosure, whatever its reviews.
- **Max** - High plus every built-in AI list, which goes to the ignore queue one list at a time.

Two switches keep games that use AI only for translation or have AI inside the game. A third one, on by default and shown at High and Max, keeps ignoring games whose developer removed the AI disclosure. All three apply to the AI lists too. High and Max are automation, so the [FAQ](#faq) answer about Steam's rules applies to them.

Steam's search page has the same slider and switches in its filter column, under Narrow by AI usage. The Hide AI games box there takes AI games out of the search results, except the ones on your wishlist or in your library. High and Max turn it on.

The AI lists are built in advance and come with the extension. Their accuracy isn't guaranteed. If a game is listed by mistake, [open an issue](https://github.com/BrineStorm/Steam-Ignore-Like-a-Pro/issues).

<img src="assets/demo-ai.gif" alt="Demo AI filter" width="600" />

## Tags filter

The Tags tab does for the Steam tags you pick what the AI tab does for AI games. Pick up to 5 tags by Steam's own names and choose how many of a game's top tags to check. The tags you excluded in your Steam store preferences count too. Low marks the games with those tags on store pages, Medium also blurs their covers, and High adds them to the ignore queue as you browse. High is automation, so the [FAQ](#faq) answer about Steam's rules applies to it.

## Panel & history

- **Quick Settings** - Customize gestures or hotkeys, configure ignore modes to suit your browsing style, and toggle specific features or the entire extension directly from the panel.
- **Recent** - One timeline of your recent ignores and un-ignores in the extension panel, each with an icon of where it came from. Click an entry to open the game, curator or bundle. This is just the extension's own local log.
- **Bulk Un-ignore** - The **Undo** button in the panel rolls back everything from the last N hours or days, or the last N titles, without hunting down each store page. It also reaches games the per-game gesture can't, such as ones ignored in another tab or by the queue helpers, and is paced by the same rate limiter as the ignores.
- **Localization** - The interface is available in 24 languages. Pick yours right in the panel.

### Where the panel lives

- **On the page** (default) - a small launcher docked in the top-right of every Steam Store page, so it works everywhere, including the Steam desktop client where the browser toolbar isn't available.
- **In the toolbar popup** - the classic browser action popup. Switch to it from the interface toggle in the settings. In this mode the on-page launcher steps aside to a faint beacon in the corner. (The toolbar popup is unavailable inside the Steam desktop client, so this mode is disabled there.)

You can freely switch between the two views with the toggle in the settings, and bring the panel back onto the page at any time with <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd> on any Steam Store page.

## Automation helpers

> [!WARNING]
> **Earn sale rewards by hand first.** During a Steam sale with Discovery Queue rewards, auto-ignore in the Discovery Queue waits, and the Classic Discovery Queue still ignores but leaves Next to you, until you've gone through **one** queue yourself.
>
> We recommend version 1.4.3 or later.

### Curator Ignore Queue

Stage a whole curator's list into an ignore queue from the curator page, optionally filtered, and let the extension work through it at a measured pace. Jobs can be paused, resumed, or dropped while they run, and progress is visible in the interface. On Chrome/Edge the queue keeps draining in the background with no Steam tab open. On Firefox it advances while a Steam Store page is open. Games in your library and on your wishlist are skipped and counted.

<img src="assets/demo-curator.gif" alt="Demo Curator Ignore Queue" width="600" />

### Built-in Ignore Lists

Add a whole list to the same ignore queue with the lists icon in the lower left corner of the extension's panel. The lists are AI-generated games (by release year), Denuvo DRM, kernel access (kernel-level anti-cheat and EULAs that ask for kernel access), In-App Purchases, every VR game, known bad games, lesser-known bad games, overpriced games (a regular price of €100 or more), invasive EULA terms and EULA that can change at any time. They are built in advance and come with the extension. A blue dot marks a list that changed after you ran it, and the ⟳ button next to a list runs it by itself after each extension update that changes it. Games in your library and on your wishlist are skipped here too.

<img src="assets/demo-lists.gif" alt="Demo Built-in Ignore Lists" width="600" />

### Bundles and DLCs

A bundle's page has an "Add bundle to ignore list" button, and a DLC's page has an "Add DLCs to ignore list" one. They add the whole bundle or all of the game's DLCs to the same ignore queue, with or without Already Played games. Games in your library and on your wishlist are skipped.

<img src="assets/demo-bundle.gif" alt="Demo bundle and DLC ignore" width="600" />

### Genre/Category Discovery Queue Helper

This helper works with any tag, beyond the 10 that Steam lets you exclude. Open the Discovery Queue on a tag, genre or category page (such as Racing or VR) and run the helper to quickly ignore **all** games from that list, or only those with bad reviews. Games on your wishlist are passed over.

<img src="assets/demo-queue.gif" alt="Demo Discovery Queue" width="600" />

### Classic Discovery Queue Helper

Automate ignoring while browsing through your daily Discovery Queue. Configurable to automatically ignore games that meet your criteria (e.g., Mixed/Negative reviews, or every game), or ignore and scroll forward for you. A game on your wishlist is marked and left for you to pass with Next.

<img src="assets/demo-queue2.gif" alt="Demo Classic Discovery Queue" width="600" />

## Privacy

No tracking, no analytics, no external servers.

- Runs exclusively on https://store.steampowered.com/*
- Your settings and ignore history are stored locally in `chrome.storage` and never leave your browser.
- API calls go directly to Steam's official endpoints.
- **The extension never asks for or stores your password or a Steam API key.** It works through the Steam session you are signed in to, and your Steam data stays in your browser.
- It does not send data to third-party servers, inject remote code, or use analytics.

See [PRIVACY.md](./PRIVACY.md) for the full privacy policy.

## Install

The extension is published on both stores - this is the recommended way to install it:

- **Chrome | Edge** - [Chrome Web Store](https://chromewebstore.google.com/detail/odammmlfgeicckclecklaidnogfibanj)
- **Firefox** - [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/steam-ignore-like-a-pro/)

<details>
<summary><strong>From source</strong> - for development, or to run a build ahead of the store release</summary>

1. Clone or download the repository.
2. Open a terminal in the project root and run `npm install`.
3. Run `npm run build` (or `node build.js`) to generate the `dist/` folders.

**Chrome | Edge**

1. Open *chrome://extensions* or *edge://extensions*
2. Turn on **Developer mode**
3. Click **Load unpacked**
4. Select the `dist/chromium` folder from the built project.

**Firefox**

1. Open *about:debugging#/runtime/this-firefox*
2. Click **Load Temporary Add-on**
3. Select the `manifest.json` file located inside the `dist/firefox` folder.

</details>

## FAQ

<details>
<summary><strong>Why use this instead of Steam's native ignore?</strong></summary>

Steam's native "Ignore" button is missing on many Steam pages and widgets, and where it exists, ignoring takes several clicks (hover over the game's capsule → click ▪▪▪ → click "Ignore"), with no "Played on Another Platform" option in that menu. Steam also has no way to ignore a list of games at once. The extension gives you one-gesture ignore on any Steam page and widget, an automatic AI game filter, auto-ignore by tags, bulk ignore from built-in lists and much more for your convenience.

</details>

<details>
<summary><strong>How do I ignore many games on Steam at once?</strong></summary>

Steam itself ignores one game at a time. With the extension you can, for example, add a built-in list (games with AI content, Denuvo, OS kernel access, invasive EULA terms, known bad games and more) or a curator's whole list to the ignore queue, ignore a whole bundle or a game with all its DLCs with one gesture, ignore all games of a developer or publisher without opening its page, or set up bulk ignore as you browse the store by turning on the High level of the AI game or Tags filter.

</details>

<details>
<summary><strong>Does using this extension comply with Steam's rules?</strong></summary>

Yes, as far as ignores and un-ignores by gesture, button or hotkey go. Each one fires once per action you take, like a click on Steam's "Ignore" button. The queue helpers, the High and Max AI filter levels, the High Tags filter level, the ignore queue (curator lists, built-in lists with their auto-update, bundles and DLCs) and bulk undo are automation. Section 4.C of the [Steam Subscriber Agreement](https://store.steampowered.com/subscriber_agreement/) prohibits non-human-controlled interaction with Steam, including earning rewards or progress without genuine user input, so use the automation features at your own discretion and with the risk in mind. The extension doesn't earn sale rewards for you and isn't designed to. It also has a built-in safeguard that paces the requests it sends to Steam, one at a time. The final word, however, belongs to Valve, along with the company's stance on and measures against this or any other Steam automation extension.

</details>

<details>
<summary><strong>Can I undo an ignore?</strong></summary>

Yes, at any time. The extension doesn't block Steam's Ignore button on the game's page. You can also draw a circle or a zigzag over a game's capsule, or click the IGNORED badge on it, to take a single ignore back. And on the extension's panel, in the "Total Ignored" row, there is an undo button (↩️) where you choose which recent ignores to roll back and add an undo task.

</details>

<details>
<summary><strong>Does it work if my Steam interface is not in English?</strong></summary>

Yes. The extension is language-agnostic. It works regardless of the language settings you have chosen in your Steam account.

</details>

<details>
<summary><strong>Does it work on macOS and Linux?</strong></summary>

Yes. On macOS and Linux the right-click menu opens as soon as the right button is pressed, so the extension holds that menu back on a click over a game's capsule when ignore or undo is set to a gesture. You can also assign the ignore to other keys (for example Shift + Left-Click) in the settings behind the gear button, under Manual Ignore.

</details>

<details>
<summary><strong>Can I ignore a bundle or a set of several games?</strong></summary>

Yes. Swipe over the bundle's capsule, then swipe over it once more to confirm. Or open the bundle's page and click "Add to ignore queue". Every game and DLC in the bundle goes to the ignore queue and is ignored at the usual pace. Games in your library and on your wishlist are skipped.

</details>

## Documentation

- [CHANGELOG.md](./CHANGELOG.md) - what changed in each release.
- [TESTING.md](./TESTING.md) - the test layers, how to run them, and how to write a test.
- [PRIVACY.md](./PRIVACY.md) - privacy policy for users and the Chrome Web Store.

<details>
<summary><strong>Project structure</strong></summary>

- `platform/` - MV3 manifests, one per target (`chromium/manifest.json`, `firefox/manifest.json`).
- `build.js` - Node script to compile platform-specific distributions (Chromium/Firefox).
- `styles/styles.css` - Global CSS for injected badges and tooltips.
- `ui/` - Contains the popup interface (HTML, CSS, JS).
- `assets/` - Extension icons and other media files.
- `data/presets.json` - The built-in ignore lists, built by `scripts/build-presets.js` from a scan of Steam store pages.
- `data/dlc.json` - The DLCs of each game, from the same scan, which follow their game's ignore.
- `src/utils.js`, `src/game-name.js` - Shared content-script utilities, the Steam API calls, and game name extraction.
- `src/manual-ignore/` - Modules for handling swipe gestures, hotkeys, bundle ignores, and rendering badges on the storefront.
- `src/discovery-queue/` - The helper's panel in Steam's Discovery Queue window (tag, genre and category queues).
- `src/explore-queue/` - The Classic Discovery Queue helper (the one-game-at-a-time queue pages).
- `src/curator/` - Curator list enumeration, the ignore queue store, and the drainer that works through it.
- `src/widget/` - The on-page interface launcher and its panel.
- `src/background.js` - Chromium service worker that drains the queue with no Steam tab open.
- `src/gate.js` - Shared ignore-rate governor every request passes through.
- `src/queue-common/steam-palette.js` - Steam's review-score colours in one table, read by both queue classifiers.
- `src/ignore-log.js`, `src/undo-service.js` - Ignore journal and the undo path built on it.

</details>

## Disclaimer

This extension is provided "as is", without warranty of any kind. Use it at your own risk. Automated and bulk actions (the queue helpers, the High and Max AI filter levels, the High Tags filter level, the ignore queue with curator lists, built-in lists, bundles and DLCs, bulk undo) interact with Steam on your behalf — you are responsible for your own account and for respecting the [Steam Subscriber Agreement](https://store.steampowered.com/subscriber_agreement/). The authors are not liable for any consequences arising from its use.

Steam Ignore Like a Pro is not affiliated with, endorsed by, or sponsored by Valve Corporation or Steam.

## License

[GPL-3.0-or-later](./LICENSE). Releases up to v1.1 were under [MPL 2.0](./LICENSE.MPL).
