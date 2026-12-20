# Study Mode

A Chrome extension that blocks social media, streaming and game sites while you study. Start Study Mode, and those sites are replaced by a blurred page that says Study Mode is on, until the session ends.

## How it looks

Start a session from the popup: pick a mode, pick a length and press Start.

![The popup with 25 minutes picked and Start pressed, then the timer counting down](images/start-session.gif)

With Study Mode on, a blocked site is replaced by a blurred page that shows the time left.

![Typing instagram.com in the address bar and landing on the blurred Study Mode page](images/blocked-page.gif)

Take a break, end it early, or turn Study Mode off in one press.

![The popup during a break, then back to studying, then turned off](images/breaks-and-off.gif)

The Settings page has your own sites, an all-time total and a daily history. The numbers in this clip are example data.

![The Settings page: adding a site, then scrolling to the all-time total and daily history](images/settings.gif)

## What it does

- **Three ways to study.** A fixed length (25, 45, 60 or 90 minutes, or any number you type), a stopwatch that counts up until you stop it, or Pomodoro (25 minutes of study, a 5 minute break, and a 15 minute break after every fourth round).
- **A built-in block list.** 32 sites: social media, streaming, game sites and chess sites. It lives in `extension/builtin-sites.txt`. YouTube is not on it, since it is often used for studying.
- **Your own sites.** Add any site in Settings. A plain address like `example.com` blocks the site and its subdomains. An address with a path, like `nytimes.com/games`, blocks only that part of the site.
- **Rules about removing sites.** Built-in sites can never be removed. Sites you added can be removed, but never while study mode is on.
- **A blurred blocked page.** A blocked site is stopped before it loads and replaced by a blurred page with the site name and the time left.
- **Turn it off whenever you want.** The popup has a Turn off Study Mode button. There is nothing to type and nothing to wait for.
- **Breaks.** A break button gives you a break of 5, 10, 15, 20 or 30 minutes (your choice in Settings, 15 by default). The study timer pauses during a break. You can end a break early.
- **Study time and history.** The popup shows how long you studied today. The Settings page shows an all-time total and, for each day, how many sessions you did, how long you studied, how many breaks you took and the real minutes those breaks lasted.

## Install it

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on Developer mode (top right).
4. Click Load unpacked and choose the `extension` folder.
5. To block sites in Incognito windows too, click Details on Study Mode and turn on Allow in Incognito. Chrome only runs extensions there if you allow it.

## Use it

Click the Study Mode icon, pick a mode and press Start. The icon shows ON while sites are blocked and BRK on a break. Open Settings from the popup to add sites, change the break length or see your history.

## Things it cannot do

Study Mode is not a hard lock. You can turn it off from the popup at any time, and Chrome lets anyone disable or remove an extension in two clicks. It works as a reminder and a barrier against impulse clicks, so it only helps if you want it to. Only the main page of a site is blocked, not content that other sites embed from it.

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
images/        the demo GIFs shown above
tests/         the three test files
LICENSE        MIT
```

## License

MIT. See `LICENSE`.
