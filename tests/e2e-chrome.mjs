// End-to-end check in a real (headless) Chrome. Local only: uses *.localhost addresses,
// which Chrome treats as this computer, so no real website is contacted.
// Run with:  node tests/e2e-chrome.mjs
// It starts a headless Chrome with a throwaway profile, loads the extension, and drives
// the real popup, settings page and blocked page. Set CHROME_PATH if Chrome is installed
// somewhere else (the default is the usual macOS location).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const EXT = fileURLToPath(new URL('../extension', import.meta.url));
const PROFILE = fileURLToPath(new URL('./.chrome-profile', import.meta.url));
const PORT = 9333;
const PHRASE = "I am done studying, I know I'm about to play a game.";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(PROFILE, { recursive: true, force: true });
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + PROFILE,
    '--enable-unsafe-extension-debugging', // lets us load the extension with a debugging command
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-default-apps',
    'about:blank',
  ],
  { stdio: 'ignore' }
);

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    failed++;
    console.log('FAIL ' + name + '\n     ' + e.message);
  }
}

try {
  // ---------- connect to Chrome ----------
  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try {
      wsUrl = (await (await fetch('http://127.0.0.1:' + PORT + '/json/version')).json()).webSocketDebuggerUrl;
    } catch {
      await sleep(500);
    }
  }
  assert.ok(wsUrl, 'Chrome did not start');
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => (ws.onopen = r));
  let nextId = 1;
  const waiting = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) {
      const { resolve, reject } = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });

  // ---------- find the extension ----------
  // (Chrome 159 ignores the --load-extension flag, so we load it with a debugging command.)
  const extId = (await send('Extensions.loadUnpacked', { path: EXT })).id;
  assert.ok(extId, 'the extension did not load');
  for (let i = 0; i < 40; i++) {
    const { targetInfos } = await send('Target.getTargets');
    if (targetInfos.some((t) => t.type === 'service_worker' && t.url === 'chrome-extension://' + extId + '/background.js')) break;
    await sleep(500);
  }
  console.log('extension loaded, id ' + extId);
  const base = 'chrome-extension://' + extId + '/';

  // ---------- tab helpers ----------
  async function openTab(url) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Runtime.enable', {}, sessionId);
    await send('Page.enable', {}, sessionId);
    if (url !== 'about:blank') await send('Page.navigate', { url }, sessionId);
    await sleep(900);
    return { targetId, sessionId };
  }
  const urlOf = async (tab) => (await send('Target.getTargetInfo', { targetId: tab.targetId })).targetInfo.url;
  async function go(tab, url) {
    await send('Page.navigate', { url }, tab.sessionId);
    await sleep(900);
    return urlOf(tab);
  }
  async function ev(tab, expression) {
    const r = await send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      tab.sessionId
    );
    if (r.exceptionDetails) throw new Error('page error: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
    return r.result.value;
  }

  const control = await openTab(base + 'options.html'); // a tab we use to send messages
  const msg = (m) => ev(control, 'chrome.runtime.sendMessage(' + JSON.stringify(m) + ')');
  const site = await openTab('about:blank'); // a tab we browse with

  // ---------- idle ----------
  await test('idle: status works and nothing is blocked', async () => {
    const s = await msg({ type: 'status' });
    assert.equal(s.ok, true);
    assert.equal(s.session, null);
    assert.equal(s.builtin.length, 32);
  });
  await test('can add test sites', async () => {
    assert.equal((await msg({ type: 'addSite', text: 'blocktest.localhost' })).ok, true);
    assert.equal((await msg({ type: 'addSite', text: 'pathtest.localhost/games' })).ok, true);
  });
  await test('idle: a listed site is NOT redirected', async () => {
    const u = await go(site, 'http://blocktest.localhost:1/');
    assert.ok(!u.startsWith(base), 'redirected while idle: ' + u);
  });

  await test('settings page: the break length dropdown saves a choice', async () => {
    const o = await openTab(base + 'options.html');
    await sleep(500);
    const choices = await ev(o, "[...document.querySelectorAll('#breakLength option')].map(x => x.value).join(',')");
    assert.equal(choices, '5,10,15,20,30');
    assert.equal(await ev(o, "document.getElementById('breakLength').value"), '15'); // default
    await ev(o, "(() => { const s = document.getElementById('breakLength'); s.value = '10'; s.dispatchEvent(new Event('change')); })()");
    await sleep(500);
    assert.equal((await msg({ type: 'status' })).settings.breakMinutes, 10);
    await send('Target.closeTarget', { targetId: o.targetId });
  });

  // ---------- study mode on ----------
  await test('start a 25 min session', async () => {
    const r = await msg({ type: 'startSession', mode: 'fixed', minutes: 25 });
    assert.equal(r.ok, true);
  });
  await test('study mode: domain is redirected to the blurred page', async () => {
    const u = await go(site, 'http://blocktest.localhost:1/');
    assert.ok(u.startsWith(base + 'blocked.html?site=blocktest.localhost'), 'got ' + u);
  });
  await test('study mode: subdomain is redirected too', async () => {
    const u = await go(site, 'http://www.blocktest.localhost:1/some/page');
    assert.ok(u.startsWith(base + 'blocked.html'), 'got ' + u);
  });
  await test('study mode: path rule blocks /games/x but not /news', async () => {
    // (no port number here: a path rule matches "host/path", like real sites do)
    const a = await go(site, 'http://pathtest.localhost/games/chess');
    assert.ok(a.startsWith(base + 'blocked.html?site=pathtest.localhost'), 'games: ' + a);
    const b = await go(site, 'http://pathtest.localhost/news');
    assert.ok(!b.startsWith(base), 'news was redirected: ' + b);
  });

  // ---------- the blocked page itself ----------
  await go(site, 'http://blocktest.localhost:1/');
  await test('blocked page shows the site name, a timer and the sentence', async () => {
    assert.equal(await ev(site, "document.getElementById('siteName').textContent"), 'blocktest.localhost');
    assert.match(await ev(site, "document.getElementById('timer').textContent"), /^Study time left: \d\d:\d\d/);
    assert.equal(await ev(site, "document.getElementById('phrase').textContent"), PHRASE);
  });
  await test('blocked page is blurred (background has a blur filter)', async () => {
    const f = await ev(site, "getComputedStyle(document.querySelector('.blur-bg')).filter");
    assert.match(f, /blur/);
  });
  await test('wrong sentence: error shown, study mode stays on', async () => {
    await ev(site, "(() => { const i = document.getElementById('typed'); i.value = 'I give up'; document.getElementById('endBtn').click(); })()");
    await sleep(500);
    assert.ok((await ev(site, "document.getElementById('error').textContent")).length > 0);
    assert.ok((await msg({ type: 'status' })).session);
  });
  await test('pasting into the sentence box is blocked', async () => {
    const blocked = await ev(
      site,
      "(() => { const e = new Event('paste', {cancelable: true}); document.getElementById('typed').dispatchEvent(e); return e.defaultPrevented; })()"
    );
    assert.equal(blocked, true);
  });

  // ---------- breaks ----------
  await test('break: sites open again, and the blocked tab sends you on to the site', async () => {
    assert.equal((await msg({ type: 'startBreak' })).ok, true);
    const tab2 = await openTab('about:blank');
    const u = await go(tab2, 'http://blocktest.localhost:1/');
    assert.ok(!u.startsWith(base), 'still blocked during break: ' + u);
    await sleep(4000); // the blocked page checks every 3 seconds
    const old = await urlOf(site);
    assert.ok(!old.startsWith(base), 'blocked tab did not move on: ' + old);
    await send('Target.closeTarget', { targetId: tab2.targetId });
  });
  await test('ending the break blocks again', async () => {
    assert.equal((await msg({ type: 'endBreak' })).ok, true);
    const u = await go(site, 'http://blocktest.localhost:1/');
    assert.ok(u.startsWith(base + 'blocked.html'), 'got ' + u);
  });

  // ---------- popup and settings pages ----------
  await test('settings page: remove buttons are disabled during study mode', async () => {
    const o = await openTab(base + 'options.html');
    await sleep(500);
    const info = await ev(
      o,
      "(() => { const b = [...document.querySelectorAll('#userSites button')]; return {n: b.length, allDisabled: b.every(x => x.disabled), builtin: document.querySelectorAll('#builtinSites li').length}; })()"
    );
    assert.equal(info.n, 2);
    assert.equal(info.allDisabled, true);
    assert.equal(info.builtin, 32);
    await send('Target.closeTarget', { targetId: o.targetId });
  });
  await test('popup: shows study mode on with a timer and a break button', async () => {
    const p = await openTab(base + 'popup.html');
    await sleep(600);
    const info = await ev(
      p,
      "({pill: document.getElementById('pill').textContent, timer: document.getElementById('bigTimer').textContent, breakShown: !document.getElementById('breakBtn').hidden, breakLabel: document.getElementById('breakBtn').textContent, idleHidden: document.getElementById('idleView').hidden})"
    );
    assert.equal(info.pill, 'Study mode on');
    assert.match(info.timer, /^\d\d:\d\d/);
    assert.equal(info.breakShown, true);
    assert.equal(info.breakLabel, 'Take a 10 min break'); // follows the Settings choice
    assert.equal(info.idleHidden, true);
    await send('Target.closeTarget', { targetId: p.targetId });
  });

  // ---------- ending with the right sentence ----------
  await test('right sentence on the blocked page ends study mode', async () => {
    await ev(
      site,
      '(() => { const i = document.getElementById("typed"); i.value = ' + JSON.stringify(PHRASE) + '; document.getElementById("endBtn").click(); })()'
    );
    await sleep(1200);
    assert.equal((await msg({ type: 'status' })).session, null);
    const u = await go(site, 'http://blocktest.localhost:1/');
    assert.ok(!u.startsWith(base), 'still blocked after ending: ' + u);
  });
  await test('after the session: own sites can be removed, built-in cannot', async () => {
    assert.equal((await msg({ type: 'removeSite', entry: 'instagram.com' })).ok, false);
    assert.equal((await msg({ type: 'removeSite', entry: 'blocktest.localhost' })).ok, true);
    assert.equal((await msg({ type: 'removeSite', entry: 'pathtest.localhost/games' })).ok, true);
  });
  await test('popup: starting a stopwatch from the buttons works', async () => {
    const p = await openTab(base + 'popup.html');
    await sleep(600);
    await ev(p, "[...document.querySelectorAll('#modes button')].find(b => b.textContent === 'Stopwatch').click()");
    await ev(p, "document.getElementById('startBtn').click()");
    await sleep(900);
    const pill = await ev(p, "document.getElementById('pill').textContent");
    assert.equal(pill, 'Study mode on');
    await send('Target.closeTarget', { targetId: p.targetId });
    await msg({ type: 'endSession', typed: PHRASE });
  });

  ws.close();
} catch (e) {
  failed++;
  console.log('SETUP FAILED: ' + e.message);
} finally {
  chrome.kill();
  await sleep(500);
  fs.rmSync(PROFILE, { recursive: true, force: true });
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
