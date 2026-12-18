// Tests for extension/logic.js. Run with:  node tests/test-logic.mjs
import assert from 'node:assert/strict';
import * as L from '../extension/logic.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    console.log('FAIL ' + name + '\n     ' + e.message);
    process.exitCode = 1;
  }
}
const MIN = 60000;
const T0 = new Date(2026, 11, 18, 10, 0, 0).getTime(); // 18 Dec 2026, 10:00 local

// ---- sites ----
test('parseSiteEntry cleans addresses', () => {
  assert.equal(L.parseSiteEntry('https://www.Instagram.com/'), 'instagram.com');
  assert.equal(L.parseSiteEntry('nytimes.com/games/'), 'nytimes.com/games');
  assert.equal(L.parseSiteEntry('  x.com  '), 'x.com');
  assert.equal(L.parseSiteEntry('1v1.lol'), '1v1.lol');
  assert.equal(L.parseSiteEntry('https://chess.com/play?x=1#top'), 'chess.com/play');
});
test('parseSiteEntry rejects junk', () => {
  for (const bad of ['', '   ', 'hello', 'a b.com', 'http://', '# comment', 'localhost', 'x.c', 'bad..com', null, 42]) {
    assert.equal(L.parseSiteEntry(bad), null, 'should reject: ' + bad);
  }
});
test('parseSiteList skips blanks, comments and repeats', () => {
  assert.deepEqual(L.parseSiteList('a.com\n\n# note\nA.com\nb.io/x\r\nnonsense'), ['a.com', 'b.io/x']);
});
test('built-in list file parses fully (32 entries, YouTube absent)', async () => {
  const fs = await import('node:fs');
  const text = fs.readFileSync(new URL('../extension/builtin-sites.txt', import.meta.url), 'utf8');
  const sites = L.parseSiteList(text);
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  assert.equal(sites.length, lines.length, 'every non-comment line must be a valid site');
  assert.equal(sites.length, 32);
  assert.ok(sites.includes('nytimes.com/games'));
  assert.ok(!sites.some((s) => s.includes('youtube')));
});
test('mergeSites puts built-in first and removes repeats', () => {
  assert.deepEqual(L.mergeSites(['a.com', 'b.com'], ['b.com', 'c.com']), ['a.com', 'b.com', 'c.com']);
});
test('buildRules makes domain and path rules', () => {
  const rules = L.buildRules(['x.com', 'nytimes.com/games'], 'chrome-extension://abc/blocked.html');
  assert.equal(rules.length, 2);
  assert.deepEqual(rules[0].condition, { requestDomains: ['x.com'], resourceTypes: ['main_frame'] });
  assert.deepEqual(rules[1].condition, { urlFilter: '||nytimes.com/games', resourceTypes: ['main_frame'] });
  assert.equal(rules[0].id, 1);
  assert.equal(rules[1].id, 2);
  assert.equal(rules[1].action.redirect.url, 'chrome-extension://abc/blocked.html?site=nytimes.com%2Fgames');
});
test('urlMatchesSite handles subdomains, paths and non-web pages', () => {
  assert.ok(L.urlMatchesSite('https://www.instagram.com/p/abc', 'instagram.com'));
  assert.ok(L.urlMatchesSite('https://m.instagram.com/', 'instagram.com'));
  assert.ok(!L.urlMatchesSite('https://notinstagram.com/', 'instagram.com'));
  assert.ok(!L.urlMatchesSite('https://instagram.com.evil.io/', 'instagram.com'));
  assert.ok(L.urlMatchesSite('https://www.nytimes.com/games/wordle', 'nytimes.com/games'));
  assert.ok(!L.urlMatchesSite('https://www.nytimes.com/section/world', 'nytimes.com/games'));
  assert.ok(!L.urlMatchesSite('chrome://extensions', 'extensions'));
  assert.ok(!L.urlMatchesSite('not a url', 'x.com'));
});
test('canRemoveSite follows Arjun\'s rules', () => {
  const builtin = ['a.com'];
  const user = ['mine.com'];
  assert.equal(L.canRemoveSite('a.com', builtin, user, null).ok, false); // built-in
  assert.equal(L.canRemoveSite('mine.com', builtin, user, {}).ok, false); // during a session
  assert.equal(L.canRemoveSite('mine.com', builtin, user, null).ok, true);
  assert.equal(L.canRemoveSite('other.com', builtin, user, null).ok, false);
});

// ---- phrase ----
test('phrase ignores capitals and extra spaces, not punctuation', () => {
  assert.ok(L.phraseMatches("i AM done studying,   I know I'm about to play a game."));
  assert.ok(!L.phraseMatches("I am done studying I know I'm about to play a game"));
  assert.ok(!L.phraseMatches(''));
});

// ---- fixed session ----
test('fixed session ends by itself and records study time', () => {
  const { session } = L.startSession('fixed', { minutes: 45 }, T0);
  assert.equal(L.shouldBlock(session), true);
  const early = L.advance(session, T0 + 44 * MIN);
  assert.equal(early.session !== null, true);
  assert.deepEqual(early.events, []);
  const done = L.advance(session, T0 + 46 * MIN);
  assert.equal(done.session, null);
  assert.equal(done.events[0].type, 'study');
  assert.equal(done.events[0].ms, 45 * MIN);
  assert.equal(done.events[1].type, 'sessionEnded');
});
test('fixed session rejects bad lengths', () => {
  for (const m of [0, -5, 1.5, 'abc', 601, null]) assert.throws(() => L.startSession('fixed', { minutes: m }, T0));
});
test('break pauses the fixed timer and returns it unchanged', () => {
  let { session } = L.startSession('fixed', { minutes: 45 }, T0);
  const b = L.startBreak(session, T0 + 10 * MIN); // 35 min left
  assert.equal(L.shouldBlock(b.session), false);
  assert.equal(b.events[0].ms, 10 * MIN);
  assert.equal(b.session.studyRemainingMs, 35 * MIN);
  assert.equal(b.session.phaseEndsAt, T0 + 25 * MIN);
  const r = L.endBreak(b.session, T0 + 14 * MIN); // ended early after 4 minutes
  assert.equal(r.events[0].type, 'break');
  assert.equal(r.events[0].ms, 4 * MIN);
  assert.equal(L.shouldBlock(r.session), true);
  assert.equal(r.session.phaseEndsAt, T0 + 14 * MIN + 35 * MIN);
});
test('a break that runs its full 15 minutes ends by itself', () => {
  let { session } = L.startSession('fixed', { minutes: 45 }, T0);
  session = L.startBreak(session, T0 + 5 * MIN).session;
  const a = L.advance(session, T0 + 5 * MIN + L.BREAK_MINUTES * MIN + 1);
  assert.equal(a.events[0].type, 'break');
  assert.equal(a.events[0].ms, L.BREAK_MINUTES * MIN);
  assert.equal(a.session.phase, 'study');
  assert.equal(a.session.phaseEndsAt, T0 + 5 * MIN + L.BREAK_MINUTES * MIN + 40 * MIN);
});
test('break length follows the setting and only allows the dropdown choices', () => {
  const { session } = L.startSession('fixed', { minutes: 45 }, T0);
  const b = L.startBreak(session, T0 + MIN, 30);
  assert.equal(b.session.phaseEndsAt, T0 + MIN + 30 * MIN);
  assert.throws(() => L.startBreak(session, T0 + MIN, 17));
  assert.equal(L.parseBreakMinutes('10'), 10);
  assert.equal(L.parseBreakMinutes(7), null);
  assert.equal(L.parseBreakMinutes('abc'), null);
  assert.ok(L.BREAK_LENGTH_CHOICES_MINUTES.includes(L.BREAK_MINUTES), 'the default is one of the choices');
});
test('cannot start a second break or end a break that is not running', () => {
  let { session } = L.startSession('fixed', { minutes: 45 }, T0);
  assert.throws(() => L.endBreak(session, T0 + MIN));
  session = L.startBreak(session, T0 + MIN).session;
  assert.throws(() => L.startBreak(session, T0 + 2 * MIN));
});
test('ending a session mid-break records the break actually taken', () => {
  let { session } = L.startSession('fixed', { minutes: 45 }, T0);
  session = L.startBreak(session, T0 + 5 * MIN).session;
  const e = L.endSession(session, T0 + 8 * MIN);
  assert.equal(e.session, null);
  assert.equal(e.events[0].type, 'break');
  assert.equal(e.events[0].ms, 3 * MIN);
});

// ---- stopwatch ----
test('stopwatch counts study time across a break', () => {
  let { session } = L.startSession('stopwatch', {}, T0);
  assert.equal(session.phaseEndsAt, null);
  assert.equal(L.advance(session, T0 + 500 * MIN).session !== null, true); // never ends by itself
  const b = L.startBreak(session, T0 + 20 * MIN);
  assert.equal(b.session.studyElapsedMs, 20 * MIN);
  const r = L.endBreak(b.session, T0 + 30 * MIN);
  const d = L.describeSession(r.session, T0 + 35 * MIN);
  assert.equal(d.elapsedMs, 25 * MIN); // 20 before + 5 after
});

// ---- pomodoro ----
test('pomodoro cycles work, short break, work... long break after 4', () => {
  let { session } = L.startSession('pomodoro', {}, T0);
  let t = T0;
  const phases = [];
  for (let i = 0; i < 8; i++) {
    const end = session.phaseEndsAt;
    phases.push([session.phase, (end - session.phaseStartedAt) / MIN, session.round]);
    t = end;
    const a = L.advance(session, t);
    session = a.session;
  }
  assert.deepEqual(phases, [
    ['study', 25, 1], ['break', 5, 1],
    ['study', 25, 2], ['break', 5, 2],
    ['study', 25, 3], ['break', 5, 3],
    ['study', 25, 4], ['break', 15, 4],
  ]);
});
test('pomodoro has no manual break button', () => {
  const { session } = L.startSession('pomodoro', {}, T0);
  assert.throws(() => L.startBreak(session, T0 + MIN));
});
test('advance catches up after Chrome was closed for hours', () => {
  const { session } = L.startSession('pomodoro', {}, T0);
  const a = L.advance(session, T0 + 5 * 60 * MIN);
  const kinds = a.events.map((e) => e.type);
  assert.ok(kinds.filter((k) => k === 'study').length >= 4);
  assert.ok(a.session !== null);
  assert.ok(a.session.phaseEndsAt > T0 + 5 * 60 * MIN);
});

// ---- history ----
test('applyEvents counts sessions, study time and breaks per local day', () => {
  let h = {};
  h = L.applyEvents(h, [
    { type: 'sessionStarted', at: T0 },
    { type: 'study', ms: 10 * MIN, at: T0 + 10 * MIN },
    { type: 'break', ms: 4 * MIN, at: T0 + 14 * MIN },
    { type: 'break', ms: 15 * MIN, at: T0 + 30 * MIN },
    { type: 'sessionEnded', at: T0 + 31 * MIN },
  ]);
  assert.deepEqual(h['2026-12-18'], { sessions: 1, studyMs: 10 * MIN, breaks: 2, breakMs: 19 * MIN });
});
test('localDayKey uses the local date', () => {
  assert.equal(L.localDayKey(new Date(2026, 0, 5, 23, 59).getTime()), '2026-01-05');
  assert.equal(L.localDayKey(new Date(2026, 0, 6, 0, 1).getTime()), '2026-01-06');
});

// ---- formatting ----
test('formatClock and formatMinutes', () => {
  assert.equal(L.formatClock(0), '00:00');
  assert.equal(L.formatClock(61000), '01:01');
  assert.equal(L.formatClock(3661000), '1:01:01');
  assert.equal(L.formatClock(999), '00:01'); // rounds up so it never shows 00:00 early
  assert.equal(L.formatMinutes(15 * MIN), '15 min');
  assert.equal(L.formatMinutes(3.5 * MIN), '3.5 min');
  assert.equal(L.formatMinutes(0), '0 min');
  assert.equal(L.formatMinutes(95 * MIN), '1 h 35 min');
});

console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ', 0 failed'));
