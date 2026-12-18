// logic.js: all the rules and maths for studyLock, with no Chrome code in it,
// so it can be tested on its own (see workspace/test-logic.mjs).

// ---------- Settings: change a number here and it changes everywhere ----------
export const BREAK_MINUTES = 15; // length of the break button's break (the default)
export const BREAK_LENGTH_CHOICES_MINUTES = [5, 10, 15, 20, 30]; // what the Settings dropdown offers
export const POMODORO_WORK_MINUTES = 25;
export const POMODORO_SHORT_BREAK_MINUTES = 5;
export const POMODORO_LONG_BREAK_MINUTES = 15;
export const POMODOROS_BEFORE_LONG_BREAK = 4; // a long break after this many work rounds
export const FIXED_PRESET_MINUTES = [25, 45, 60, 90]; // quick buttons for a fixed-length session
export const MAX_CUSTOM_MINUTES = 600; // the longest custom session (10 hours)
export const TYPED_PHRASE = "I am done studying, I know I'm about to play a game.";

const MINUTE = 60 * 1000;

// ---------- Sites ----------
// A site entry is "example.com" (the domain and its subdomains)
// or "example.com/path" (only that path and everything under it).
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const PATH_RE = /^\/[a-z0-9\-._~%/]*$/;

// Turns whatever was typed or pasted into a clean entry, or null if it isn't a site.
export function parseSiteEntry(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toLowerCase();
  if (!s || s.startsWith('#')) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''); // drop "https://"
  s = s.split(/[?#]/)[0]; // drop ?query and #hash
  s = s.replace(/^www\./, '');
  const slash = s.indexOf('/');
  const host = slash === -1 ? s : s.slice(0, slash);
  const path = slash === -1 ? '' : s.slice(slash).replace(/\/+$/, '');
  if (!HOST_RE.test(host)) return null;
  if (path && !PATH_RE.test(path)) return null;
  return host + path;
}

// Reads a text file with one site per line. Blank lines and lines starting with # are skipped.
export function parseSiteList(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const entry = parseSiteEntry(line);
    if (entry && !out.includes(entry)) out.push(entry);
  }
  return out;
}

// Built-in sites first, then the ones Arjun added, with no repeats.
export function mergeSites(builtin, user) {
  const seen = new Set();
  const out = [];
  for (const entry of [...builtin, ...user]) {
    if (!seen.has(entry)) {
      seen.add(entry);
      out.push(entry);
    }
  }
  return out;
}

// Does this web address belong to a site entry? Used to move tabs that were
// already open on a blocked site when study mode starts.
export function urlMatchesSite(urlString, entry) {
  let u;
  try {
    u = new URL(urlString);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const slash = entry.indexOf('/');
  const host = slash === -1 ? entry : entry.slice(0, slash);
  const path = slash === -1 ? '' : entry.slice(slash);
  const h = u.hostname.toLowerCase();
  if (h !== host && !h.endsWith('.' + host)) return false;
  return !path || u.pathname.toLowerCase().startsWith(path);
}

// One Chrome blocking rule per site. blockedPageUrl is the extension's own blocked.html.
export function buildRules(entries, blockedPageUrl) {
  return entries.map((entry, i) => {
    const slash = entry.indexOf('/');
    const host = slash === -1 ? entry : entry.slice(0, slash);
    const condition =
      slash === -1
        ? { requestDomains: [host], resourceTypes: ['main_frame'] } // domain + subdomains
        : { urlFilter: '||' + entry, resourceTypes: ['main_frame'] }; // only this path
    return {
      id: i + 1,
      priority: 1,
      action: {
        type: 'redirect',
        redirect: { url: blockedPageUrl + '?site=' + encodeURIComponent(entry) },
      },
      condition,
    };
  });
}

// Can this site be removed right now? Built-in: never. Mid-session: never.
export function canRemoveSite(entry, builtin, user, session) {
  if (builtin.includes(entry)) return { ok: false, reason: 'Built-in sites can never be removed.' };
  if (!user.includes(entry)) return { ok: false, reason: 'That site is not in your list.' };
  if (session) return { ok: false, reason: 'Nothing can be removed while study mode is on.' };
  return { ok: true };
}

// ---------- The typed phrase ----------
// Capitals and extra spaces don't matter. Punctuation must match.
export function normalizePhrase(s) {
  return String(s).toLowerCase().replace(/\s+/g, ' ').trim();
}
export function phraseMatches(typed) {
  return normalizePhrase(typed) === normalizePhrase(TYPED_PHRASE);
}

// ---------- Sessions ----------
// A session is a plain object saved in Chrome's storage:
//   mode: "fixed" | "stopwatch" | "pomodoro"
//   phase: "study" | "break"
//   phaseStartedAt / phaseEndsAt: milliseconds (phaseEndsAt is null for a running stopwatch)
// Every function returns { session, events }. Events are what happened, so the
// caller can add them to the daily history: sessionStarted, study, break, sessionEnded.

export function parseMinutes(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= MAX_CUSTOM_MINUTES ? n : null;
}

export function startSession(mode, opts, now) {
  const base = {
    mode,
    startedAt: now,
    phase: 'study',
    breakKind: null,
    phaseStartedAt: now,
    phaseEndsAt: null,
    studyRemainingMs: null, // fixed: study time left while on a break
    studyElapsedMs: 0, // stopwatch: study time before the current stretch
    round: 1, // pomodoro: which work round we are in
  };
  const events = [{ type: 'sessionStarted', at: now }];
  if (mode === 'fixed') {
    const minutes = parseMinutes(opts && opts.minutes);
    if (minutes === null) throw new Error('Pick a length between 1 and ' + MAX_CUSTOM_MINUTES + ' minutes.');
    return { session: { ...base, phaseEndsAt: now + minutes * MINUTE }, events };
  }
  if (mode === 'stopwatch') return { session: base, events };
  if (mode === 'pomodoro') {
    return { session: { ...base, phaseEndsAt: now + POMODORO_WORK_MINUTES * MINUTE }, events };
  }
  throw new Error('Unknown mode: ' + mode);
}

// After a break, go back to studying.
function resumeStudy(s, now) {
  if (s.mode === 'fixed') {
    return {
      ...s,
      phase: 'study',
      breakKind: null,
      phaseStartedAt: now,
      phaseEndsAt: now + s.studyRemainingMs,
      studyRemainingMs: null,
    };
  }
  if (s.mode === 'stopwatch') {
    return { ...s, phase: 'study', breakKind: null, phaseStartedAt: now, phaseEndsAt: null };
  }
  return {
    ...s,
    phase: 'study',
    breakKind: null,
    round: s.round + 1,
    phaseStartedAt: now,
    phaseEndsAt: now + POMODORO_WORK_MINUTES * MINUTE,
  };
}

// Moves a session forward to "now": ends finished study stretches and finished breaks.
// Works even if Chrome was closed for hours (it catches up one phase at a time).
export function advance(session, now) {
  if (!session) return { session: null, events: [] };
  const events = [];
  let s = session;
  for (let guard = 0; guard < 10000; guard++) {
    if (s.phaseEndsAt === null || now < s.phaseEndsAt) break;
    const at = s.phaseEndsAt;
    if (s.phase === 'study') {
      events.push({ type: 'study', ms: at - s.phaseStartedAt, at });
      if (s.mode === 'fixed') {
        events.push({ type: 'sessionEnded', at, completed: true });
        return { session: null, events };
      }
      // pomodoro: the work round is over, so a break starts by itself
      const long = s.round % POMODOROS_BEFORE_LONG_BREAK === 0;
      const minutes = long ? POMODORO_LONG_BREAK_MINUTES : POMODORO_SHORT_BREAK_MINUTES;
      s = { ...s, phase: 'break', breakKind: 'pomodoro', phaseStartedAt: at, phaseEndsAt: at + minutes * MINUTE };
    } else {
      // a break ran its full length
      events.push({ type: 'break', ms: at - s.phaseStartedAt, at });
      s = resumeStudy(s, at);
    }
  }
  return { session: s, events };
}

// A break length from the Settings dropdown, or null if it isn't one of the choices.
export function parseBreakMinutes(value) {
  const n = Number(value);
  return BREAK_LENGTH_CHOICES_MINUTES.includes(n) ? n : null;
}

// The break button (fixed and stopwatch only).
export function startBreak(session, now, breakMinutes = BREAK_MINUTES) {
  if (!session) throw new Error('Study mode is not on.');
  if (parseBreakMinutes(breakMinutes) === null) throw new Error('Pick a break length from the list.');
  if (session.mode === 'pomodoro') throw new Error('Pomodoro has its own breaks.');
  if (session.phase === 'break') throw new Error('You are already on a break.');
  const studyMs = Math.max(0, now - session.phaseStartedAt);
  const next = {
    ...session,
    phase: 'break',
    breakKind: 'manual',
    phaseStartedAt: now,
    phaseEndsAt: now + breakMinutes * MINUTE,
  };
  if (session.mode === 'fixed') next.studyRemainingMs = Math.max(0, session.phaseEndsAt - now); // timer pauses
  else next.studyElapsedMs = session.studyElapsedMs + studyMs;
  return { session: next, events: [{ type: 'study', ms: studyMs, at: now }] };
}

// Ending a break early. The history records the minutes actually taken.
export function endBreak(session, now) {
  if (!session || session.phase !== 'break') throw new Error('You are not on a break.');
  const ms = Math.max(0, now - session.phaseStartedAt);
  return { session: resumeStudy(session, now), events: [{ type: 'break', ms, at: now }] };
}

// Ends study mode completely.
export function endSession(session, now) {
  if (!session) throw new Error('Study mode is not on.');
  const ms = Math.max(0, now - session.phaseStartedAt);
  const events = [{ type: session.phase === 'study' ? 'study' : 'break', ms, at: now }];
  events.push({ type: 'sessionEnded', at: now, completed: false });
  return { session: null, events };
}

// Sites are blocked only while studying (not on a break, not outside a session).
export function shouldBlock(session) {
  return !!session && session.phase === 'study';
}

// What the popup and blocked page show.
export function describeSession(session, now) {
  if (!session) return null;
  const onBreak = session.phase === 'break';
  const d = { mode: session.mode, phase: session.phase, onBreak, round: session.round, breakKind: session.breakKind };
  if (session.phaseEndsAt !== null) d.remainingMs = Math.max(0, session.phaseEndsAt - now);
  if (session.mode === 'stopwatch') {
    d.elapsedMs = session.studyElapsedMs + (onBreak ? 0 : Math.max(0, now - session.phaseStartedAt));
  }
  if (session.mode === 'fixed' && onBreak) d.studyLeftMs = session.studyRemainingMs;
  return d;
}

// ---------- Daily history ----------
export function emptyDay() {
  return { sessions: 0, studyMs: 0, breaks: 0, breakMs: 0 };
}

// The date on the user's own clock, like "2026-12-18".
export function localDayKey(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

export function applyEvents(history, events) {
  const out = { ...history };
  for (const e of events) {
    const key = localDayKey(e.at);
    const day = { ...(out[key] || emptyDay()) };
    if (e.type === 'sessionStarted') day.sessions += 1;
    else if (e.type === 'study') day.studyMs += e.ms;
    else if (e.type === 'break') {
      day.breaks += 1;
      day.breakMs += e.ms;
    }
    out[key] = day;
  }
  return out;
}

// ---------- Showing numbers ----------
export function formatClock(ms) {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
}

export function formatMinutes(ms) {
  const tenths = Math.round(Math.max(0, ms) / 6000) / 10; // minutes with one decimal
  if (tenths < 60) return (Number.isInteger(tenths) ? tenths : tenths.toFixed(1)) + ' min';
  const totalMin = Math.round(tenths);
  return Math.floor(totalMin / 60) + ' h ' + (totalMin % 60) + ' min';
}
