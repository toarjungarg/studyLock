// blocked.js: the page shown instead of a blocked site. It just says Study Mode is on.
// When study mode ends or a break starts, it sends you on to the site you wanted.
import { shouldBlock, parseSiteEntry } from './logic.js';
import { call, timerText } from './shared-ui.js';

const REFRESH_SECONDS = 3; // how often to ask the extension for the real state

const params = new URLSearchParams(location.search);
const site = parseSiteEntry(params.get('site') || ''); // null if opened directly
const el = (id) => document.getElementById(id);

el('siteName').textContent = site || 'Study Mode';

let latest = null; // the last answer from background.js

function goToSite() {
  location.replace('https://' + site);
}

function render() {
  if (!latest) return;
  const session = latest.session;

  if (!shouldBlock(session) && site) {
    // study mode ended, or a break started: the site is allowed again
    goToSite();
    return;
  }

  el('timer').textContent = session ? timerText(session, Date.now()) : '';
  if (!session) {
    el('eyebrow').textContent = 'Study Mode is off';
    el('message').textContent = 'Nothing is blocked right now. You can close this tab.';
  } else if (!shouldBlock(session)) {
    el('eyebrow').textContent = 'You are on a break';
    el('message').textContent = 'Sites are open until your break ends.';
  } else {
    el('eyebrow').textContent = 'Study Mode is on';
    el('message').textContent = site
      ? 'This site is blocked until study mode ends. Stay with it.'
      : 'Sites are blocked until study mode ends.';
  }

  // If a countdown just hit zero, ask for the new state right away.
  const remaining = session && session.phaseEndsAt !== null ? session.phaseEndsAt - Date.now() : 1;
  if (remaining <= 0) refresh();
}

async function refresh() {
  try {
    latest = await call('status');
  } catch (e) {
    el('message').textContent = e.message;
    return;
  }
  render();
}

async function closeThisTab() {
  const tab = await chrome.tabs.getCurrent();
  if (tab) chrome.tabs.remove(tab.id);
}

el('backBtn').addEventListener('click', closeThisTab);

setInterval(render, 1000);
setInterval(refresh, REFRESH_SECONDS * 1000);
refresh();
