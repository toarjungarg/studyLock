// background.js: the extension's brain (a "service worker": Chrome starts it when
// something happens and stops it when idle, so everything important is saved in
// chrome.storage.local, never kept only in memory).
//
// Saved in chrome.storage.local:
//   session     the running study mode session, or null
//   userSites   sites Arjun added in Settings
//   history     per day: sessions, study time, breaks, break time
//   settings    { breakMinutes }: chosen on the Settings page
//   blockingOn  whether blocking rules are currently switched on

import * as L from './logic.js';

const PHASE_ALARM = 'studylock-phase-end'; // goes off when a study stretch or break runs out
const HEARTBEAT_ALARM = 'studylock-heartbeat'; // a safety check, in case an alarm is missed
const HEARTBEAT_MINUTES = 1;

// ---------- One job at a time ----------
// Two buttons pressed together must not save over each other, so jobs queue up.
let queue = Promise.resolve();
function serial(job) {
  const result = queue.then(job);
  queue = result.catch(() => {});
  return result;
}

// ---------- Reading and saving ----------
async function readStore() {
  return chrome.storage.local.get({
    session: null,
    userSites: [],
    history: {},
    settings: { breakMinutes: L.BREAK_MINUTES },
    blockingOn: false,
  });
}

async function loadBuiltin() {
  const res = await fetch(chrome.runtime.getURL('builtin-sites.txt'));
  return L.parseSiteList(await res.text());
}

// Reads the saved state and moves it forward to "now" (finishing any study stretch
// or break that ran out, even while Chrome was closed). Nothing is saved yet.
async function load(now) {
  const store = await readStore();
  const adv = L.advance(store.session, now);
  const history = adv.events.length ? L.applyEvents(store.history, adv.events) : store.history;
  return { userSites: store.userSites, settings: store.settings, session: adv.session, history };
}

// Saves the new state, then makes Chrome match it (rules, alarm, badge).
async function commit(session, history, userSites) {
  await chrome.storage.local.set({ session, history, userSites });
  await syncEffects(session, userSites);
}

// ---------- Making Chrome match the saved state ----------
async function syncEffects(session, userSites) {
  const blocking = L.shouldBlock(session);
  const builtin = blocking ? await loadBuiltin() : [];
  const entries = L.mergeSites(builtin, userSites);
  await applyRules(blocking ? entries : []);
  await scheduleAlarm(session);
  await updateBadge(session);

  // When blocking has just switched on, move tabs that are already open on a blocked site.
  const { blockingOn } = await chrome.storage.local.get({ blockingOn: false });
  if (blocking && !blockingOn) await blockOpenTabs(entries);
  if (blocking !== blockingOn) await chrome.storage.local.set({ blockingOn: blocking });
}

// Only touches Chrome's rules if they actually differ, so the 1 minute check is cheap.
async function applyRules(entries) {
  const wanted = L.buildRules(entries, chrome.runtime.getURL('blocked.html'));
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  if (JSON.stringify(existing) === JSON.stringify(wanted)) return;
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules: wanted,
  });
}

async function blockOpenTabs(entries) {
  const blockedBase = chrome.runtime.getURL('blocked.html');
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.url || tab.url.startsWith(blockedBase)) continue;
    const hit = entries.find((entry) => L.urlMatchesSite(tab.url, entry));
    if (!hit) continue;
    try {
      await chrome.tabs.update(tab.id, { url: blockedBase + '?site=' + encodeURIComponent(hit) });
    } catch {
      // the tab closed meanwhile: nothing to do
    }
  }
}

async function scheduleAlarm(session) {
  if (session && session.phaseEndsAt !== null) {
    await chrome.alarms.create(PHASE_ALARM, { when: Math.max(session.phaseEndsAt, Date.now() + 1000) });
  } else {
    await chrome.alarms.clear(PHASE_ALARM);
  }
}

async function updateBadge(session) {
  if (!session) {
    await chrome.action.setBadgeText({ text: '' });
    return;
  }
  const onBreak = session.phase === 'break';
  await chrome.action.setBadgeText({ text: onBreak ? 'BRK' : 'ON' });
  await chrome.action.setBadgeBackgroundColor({ color: onBreak ? '#b87d00' : '#1b7f45' });
}

async function ensureHeartbeat() {
  const existing = await chrome.alarms.get(HEARTBEAT_ALARM);
  if (!existing) await chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: HEARTBEAT_MINUTES });
}

// ---------- What the pages ask for ----------
async function status() {
  const s = await load(Date.now());
  await commit(s.session, s.history, s.userSites);
  return {
    now: Date.now(),
    session: s.session,
    history: s.history,
    userSites: s.userSites,
    settings: s.settings,
    builtin: await loadBuiltin(),
  };
}

async function startSession({ mode, minutes }) {
  const now = Date.now();
  const s = await load(now);
  if (s.session) throw new Error('Study mode is already on.');
  const r = L.startSession(mode, { minutes }, now);
  await commit(r.session, L.applyEvents(s.history, r.events), s.userSites);
}

async function startBreak() {
  const now = Date.now();
  const s = await load(now);
  const r = L.startBreak(s.session, now, s.settings.breakMinutes);
  await commit(r.session, L.applyEvents(s.history, r.events), s.userSites);
}

async function endBreak() {
  const now = Date.now();
  const s = await load(now);
  const r = L.endBreak(s.session, now);
  await commit(r.session, L.applyEvents(s.history, r.events), s.userSites);
}

// Ending study mode needs the typed sentence. It is checked here, not only on the page.
async function endSession({ typed }) {
  if (!L.phraseMatches(typed)) throw new Error('That does not match the sentence yet.');
  const now = Date.now();
  const s = await load(now);
  if (!s.session) return; // already over
  const r = L.endSession(s.session, now);
  await commit(r.session, L.applyEvents(s.history, r.events), s.userSites);
}

async function addSite({ text }) {
  const entry = L.parseSiteEntry(text);
  if (!entry) throw new Error('That does not look like a website address. Try something like example.com.');
  const s = await load(Date.now());
  const builtin = await loadBuiltin();
  if (builtin.includes(entry)) throw new Error(entry + ' is already in the built-in list.');
  if (s.userSites.includes(entry)) throw new Error(entry + ' is already in your list.');
  await commit(s.session, s.history, [...s.userSites, entry]);
}

async function removeSite({ entry }) {
  const s = await load(Date.now());
  const builtin = await loadBuiltin();
  const check = L.canRemoveSite(entry, builtin, s.userSites, s.session);
  if (!check.ok) throw new Error(check.reason);
  await commit(s.session, s.history, s.userSites.filter((e) => e !== entry));
}

// The break length is chosen in Settings, and can't change while study mode is on
// (otherwise a break could be stretched mid-session).
async function setBreakMinutes({ minutes }) {
  const s = await load(Date.now());
  if (s.session) throw new Error('The break length can only change while study mode is off.');
  const chosen = L.parseBreakMinutes(minutes);
  if (chosen === null) throw new Error('Pick a break length from the list.');
  await chrome.storage.local.set({ settings: { ...s.settings, breakMinutes: chosen } });
}

const HANDLERS = { status, startSession, startBreak, endBreak, endSession, addSite, removeSite, setBreakMinutes };

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = msg && HANDLERS[msg.type];
  if (!handler) {
    sendResponse({ ok: false, error: 'Unknown request.' });
    return false;
  }
  serial(() => handler(msg)).then(
    async () => sendResponse({ ok: true, ...(await serial(status)) }),
    (e) => sendResponse({ ok: false, error: e.message })
  );
  return true; // the answer comes later
});

// ---------- Things that wake the worker up ----------
chrome.alarms.onAlarm.addListener(() => serial(status));
chrome.runtime.onInstalled.addListener(() => serial(async () => { await ensureHeartbeat(); await status(); }));
chrome.runtime.onStartup.addListener(() => serial(async () => { await ensureHeartbeat(); await status(); }));
