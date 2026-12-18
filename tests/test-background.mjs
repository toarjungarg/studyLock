// Runs extension/background.js against a pretend Chrome, to test the real flows.
// Run with:  node tests/test-background.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const MIN = 60000;

// ---------- pretend Chrome ----------
let store = {};
let rules = [];
let alarms = {};
let badge = { text: '', color: '' };
let tabs = [];
let listener = null;
let clockOffset = 0;
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + clockOffset;

globalThis.chrome = {
  storage: {
    local: {
      async get(defaults) {
        const out = { ...defaults };
        for (const k of Object.keys(defaults)) if (k in store) out[k] = structuredClone(store[k]);
        return out;
      },
      async set(obj) {
        for (const [k, v] of Object.entries(obj)) store[k] = structuredClone(v);
      },
    },
  },
  alarms: {
    async create(name, info) { alarms[name] = info; },
    async clear(name) { delete alarms[name]; },
    async get(name) { return alarms[name]; },
    onAlarm: { addListener() {} },
  },
  declarativeNetRequest: {
    async getDynamicRules() { return structuredClone(rules); },
    async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
      rules = rules.filter((r) => !removeRuleIds.includes(r.id)).concat(structuredClone(addRules));
    },
  },
  action: {
    async setBadgeText({ text }) { badge.text = text; },
    async setBadgeBackgroundColor({ color }) { badge.color = color; },
  },
  tabs: {
    async query() { return tabs.map((t) => ({ ...t })); },
    async update(id, { url }) { tabs.find((t) => t.id === id).url = url; },
  },
  runtime: {
    getURL: (p) => 'chrome-extension://test/' + p,
    onMessage: { addListener(fn) { listener = fn; } },
    onInstalled: { addListener() {} },
    onStartup: { addListener() {} },
  },
};
globalThis.fetch = async (url) => {
  assert.ok(String(url).endsWith('builtin-sites.txt'));
  const text = fs.readFileSync(new URL('../extension/builtin-sites.txt', import.meta.url), 'utf8');
  return { text: async () => text };
};

await import('../extension/background.js');
const send = (msg) => new Promise((resolve) => listener(msg, {}, resolve));

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    console.log('FAIL ' + name + '\n     ' + e.message);
    process.exitCode = 1;
  }
}
const PHRASE = "I am done studying, I know I'm about to play a game.";
const dayKey = () => {
  const d = new Date(Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

await test('idle: no session, no rules, 32 built-in sites', async () => {
  const r = await send({ type: 'status' });
  assert.equal(r.ok, true);
  assert.equal(r.session, null);
  assert.equal(r.builtin.length, 32);
  assert.equal(rules.length, 0);
  assert.equal(badge.text, '');
});

await test('break length setting: default 15, changeable when idle, saved', async () => {
  assert.equal((await send({ type: 'status' })).settings.breakMinutes, 15);
  assert.equal((await send({ type: 'setBreakMinutes', minutes: 7 })).ok, false); // not in the list
  const r = await send({ type: 'setBreakMinutes', minutes: 10 });
  assert.equal(r.ok, true);
  assert.equal(r.settings.breakMinutes, 10);
});

await test('start a 45 min session: rules on, badge ON, alarm set, open tab moved', async () => {
  tabs = [
    { id: 1, url: 'https://www.instagram.com/reels/' },
    { id: 2, url: 'https://www.youtube.com/watch?v=abc' },
    { id: 3, url: 'https://www.nytimes.com/games/connections' },
    { id: 4, url: 'https://www.nytimes.com/section/world' },
  ];
  const r = await send({ type: 'startSession', mode: 'fixed', minutes: 45 });
  assert.equal(r.ok, true);
  assert.equal(r.session.mode, 'fixed');
  assert.equal(rules.length, 32);
  assert.equal(badge.text, 'ON');
  assert.ok(alarms['studylock-phase-end']);
  assert.ok(tabs[0].url.startsWith('chrome-extension://test/blocked.html?site=instagram.com'));
  assert.equal(tabs[1].url, 'https://www.youtube.com/watch?v=abc'); // YouTube is allowed
  assert.ok(tabs[2].url.includes('blocked.html'), 'NYT games blocked');
  assert.equal(tabs[3].url, 'https://www.nytimes.com/section/world'); // NYT news is allowed
});

await test('YouTube has no rule, NYT rule is path-only', async () => {
  assert.ok(!rules.some((r) => JSON.stringify(r).includes('youtube')));
  const nyt = rules.find((r) => r.condition.urlFilter === '||nytimes.com/games');
  assert.ok(nyt);
});

await test('cannot start a second session', async () => {
  const r = await send({ type: 'startSession', mode: 'stopwatch' });
  assert.equal(r.ok, false);
});

await test('break length cannot change during a session', async () => {
  const r = await send({ type: 'setBreakMinutes', minutes: 30 });
  assert.equal(r.ok, false);
});

await test('break: rules off, badge BRK; break end: rules back on', async () => {
  let r = await send({ type: 'startBreak' });
  assert.equal(r.ok, true);
  assert.equal(r.session.phase, 'break');
  assert.equal(r.session.phaseEndsAt - r.session.phaseStartedAt, 10 * MIN); // the chosen length
  assert.equal(rules.length, 0);
  assert.equal(badge.text, 'BRK');
  clockOffset += 4 * MIN;
  r = await send({ type: 'endBreak' });
  assert.equal(r.ok, true);
  assert.equal(r.session.phase, 'study');
  assert.equal(rules.length, 32);
  const day = r.history[dayKey()];
  assert.equal(day.breaks, 1);
  assert.ok(Math.abs(day.breakMs - 4 * MIN) < 5000, 'about 4 minutes of break recorded');
});

await test('adding a site mid-session works and blocks it at once', async () => {
  const r = await send({ type: 'addSite', text: 'https://www.Example-Games.com/' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.userSites, ['example-games.com']);
  assert.equal(rules.length, 33);
});

await test('add rejects junk, repeats and built-in sites', async () => {
  assert.equal((await send({ type: 'addSite', text: 'not a site' })).ok, false);
  assert.equal((await send({ type: 'addSite', text: 'example-games.com' })).ok, false);
  assert.equal((await send({ type: 'addSite', text: 'instagram.com' })).ok, false);
});

await test('nothing can be removed during a session', async () => {
  const r = await send({ type: 'removeSite', entry: 'example-games.com' });
  assert.equal(r.ok, false);
  assert.match(r.error, /study mode is on/i);
});

await test('wrong sentence does not end study mode', async () => {
  const r = await send({ type: 'endSession', typed: 'I am done studying' });
  assert.equal(r.ok, false);
  const s = await send({ type: 'status' });
  assert.ok(s.session);
});

await test('right sentence (any capitals) ends study mode', async () => {
  const r = await send({ type: 'endSession', typed: PHRASE.toUpperCase() });
  assert.equal(r.ok, true);
  assert.equal(r.session, null);
  assert.equal(rules.length, 0);
  assert.equal(badge.text, '');
  assert.equal(r.history[dayKey()].sessions, 1);
});

await test('after the session: own site removable, built-in never', async () => {
  assert.equal((await send({ type: 'removeSite', entry: 'instagram.com' })).ok, false);
  const r = await send({ type: 'removeSite', entry: 'example-games.com' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.userSites, []);
});

await test('a fixed session ends by itself when time runs out', async () => {
  await send({ type: 'startSession', mode: 'fixed', minutes: 25 });
  assert.equal(rules.length, 32);
  clockOffset += 26 * MIN;
  const r = await send({ type: 'status' });
  assert.equal(r.session, null);
  assert.equal(rules.length, 0);
  assert.ok(r.history[dayKey()].studyMs >= 25 * MIN);
});

await test('pomodoro: work, auto break (rules off), back to work (rules on)', async () => {
  let r = await send({ type: 'startSession', mode: 'pomodoro' });
  assert.equal(rules.length, 32);
  clockOffset += 26 * MIN;
  r = await send({ type: 'status' });
  assert.equal(r.session.phase, 'break');
  assert.equal(rules.length, 0);
  clockOffset += 5 * MIN;
  r = await send({ type: 'status' });
  assert.equal(r.session.phase, 'study');
  assert.equal(r.session.round, 2);
  assert.equal(rules.length, 32);
  const kicked = await send({ type: 'startBreak' });
  assert.equal(kicked.ok, false); // pomodoro has no manual break
});

await test('Chrome closed for hours: state catches up on the next status', async () => {
  clockOffset += 10 * 60 * MIN;
  const r = await send({ type: 'status' });
  assert.ok(r.session);
  assert.ok(r.session.phaseEndsAt > Date.now());
});

await test('stopwatch session starts and never ends by itself', async () => {
  await send({ type: 'endSession', typed: PHRASE });
  const r = await send({ type: 'startSession', mode: 'stopwatch' });
  assert.equal(r.ok, true);
  assert.equal(r.session.phaseEndsAt, null);
  assert.equal(alarms['studylock-phase-end'], undefined);
  clockOffset += 300 * MIN;
  const s = await send({ type: 'status' });
  assert.ok(s.session);
});

console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ', 0 failed'));
