# studyLock

A Chrome extension that blocks social media, streaming and game sites while you study. Start study mode, and those sites are replaced by a blurred page until the session ends. If you really want out early, you have to type a sentence first.

## What it does

- **Three ways to study.** A fixed length (25, 45, 60 or 90 minutes, or any number you type), a stopwatch that counts up until you stop it, or Pomodoro (25 minutes of study, a 5 minute break, and a 15 minute break after every fourth round).
- **A built-in block list.** 32 sites: social media, streaming, game sites and chess sites. It lives in `extension/builtin-sites.txt`. YouTube is not on it, since it is often used for studying.
- **Your own sites.** Add any site in Settings. A plain address like `example.com` blocks the site and its subdomains. An address with a path, like `nytimes.com/games`, blocks only that part of the site.
- **Rules about removing sites.** Built-in sites can never be removed. Sites you added can be removed, but never while study mode is on.
- **Ending early takes effort.** The blocked page is blurred, and study mode only ends once you type the sentence correctly. Capitals and extra spaces do not matter, punctuation does, and pasting is turned off.
- **Breaks.** A break button gives you a break of 5, 10, 15, 20 or 30 minutes (your choice in Settings, 15 by default). The study timer pauses during a break. You can end a break early.
- **Daily history.** The Settings page shows, for each day, how many sessions you did, how long you studied, how many breaks you took and the real minutes those breaks lasted.

## Install it

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on Developer mode (top right).
4. Click Load unpacked and choose the `extension` folder.
5. To block sites in Incognito windows too, click Details on studyLock and turn on Allow in Incognito. Chrome only runs extensions there if you allow it.

## Use it

Click the studyLock icon, pick a mode and press Start. The icon shows ON while sites are blocked and BRK on a break. Open Settings from the popup to add sites, change the break length or see your history.

## Things it cannot do

Chrome lets anyone turn off or remove an extension in two clicks, and an extension cannot prevent that. The typed sentence only slows down impulse clicks, it is not a lock. Only the main page of a site is blocked, not content that other sites embed from it.

## How it works

- `extension/background.js` is the extension's service worker. It saves the session in `chrome.storage.local`, uses `chrome.alarms` to notice when a study stretch or break runs out, and switches the blocking on and off.
- Blocking uses Chrome's `declarativeNetRequest` API: one redirect rule per site, sending the page to `blocked.html`. Pages that were already open on a blocked site when study mode starts are moved too.
- `extension/logic.js` holds all the rules and the timer maths with no Chrome code in it, so it can be tested alone. Settings like the break length and the Pomodoro lengths are named constants at the top of that file.
- Timers are saved as start and end times, not counted in memory, so they survive Chrome closing or the service worker going to sleep.
- The extension asks for permission to act on all sites, because Chrome requires that for redirect rules. It never reads page contents.

## Tests

You need Node.js 22 or newer. From the project folder:

```
node tests/test-logic.mjs        # the rules and timer maths
node tests/test-background.mjs   # the background script, against a pretend Chrome
node tests/e2e-chrome.mjs        # a real headless Chrome with the extension loaded
```

The last one starts Chrome with a throwaway profile and uses only `localhost` addresses, so no real website is contacted. Set `CHROME_PATH` if Chrome is not in the usual macOS location.

## Project layout

```
extension/     the Chrome extension (load this folder)
tests/         the three test files
LICENSE        MIT
```

## License

MIT. See `LICENSE`.
