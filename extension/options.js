// options.js: the settings page (add and remove your own sites, see the daily history).
import { BREAK_LENGTH_CHOICES_MINUTES, BREAK_MINUTES, formatMinutes, shouldBlock } from './logic.js';
import { call, modeName } from './shared-ui.js';

const HISTORY_DAYS_SHOWN = 60; // how many days the history table lists

const el = (id) => document.getElementById(id);
let latest = null; // last answer from background.js

function render() {
  if (!latest) return;
  const session = latest.session;
  const locked = !!session; // nothing can be removed during a session (breaks included)

  el('sessionLine').textContent = session
    ? 'Study mode is on (' + modeName(session.mode) + ')' + (shouldBlock(session) ? '.' : ', on a break.') +
      ' Sites can be added, but not removed, until it ends.'
    : 'Study mode is off.';

  // my sites
  const list = el('userSites');
  list.textContent = '';
  for (const entry of latest.userSites) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = entry;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'danger';
    btn.textContent = 'Remove';
    btn.disabled = locked;
    btn.title = locked ? 'Nothing can be removed while study mode is on.' : '';
    btn.addEventListener('click', () => act('removeSite', { entry }));
    li.append(name, btn);
    list.appendChild(li);
  }
  el('userEmpty').hidden = latest.userSites.length > 0;

  // break length: a dropdown, locked while study mode is on
  const select = el('breakLength');
  if (!select.options.length) {
    for (const minutes of BREAK_LENGTH_CHOICES_MINUTES) {
      select.add(new Option(minutes + ' minutes', String(minutes)));
    }
  }
  select.value = String(latest.settings ? latest.settings.breakMinutes : BREAK_MINUTES);
  select.disabled = locked;

  // built-in sites
  el('builtinCount').textContent = '(' + latest.builtin.length + ')';
  const built = el('builtinSites');
  built.textContent = '';
  for (const entry of latest.builtin) {
    const li = document.createElement('li');
    li.textContent = entry;
    built.appendChild(li);
  }

  // all-time total: adds up every saved day (the history is never trimmed,
  // only the table below is limited to HISTORY_DAYS_SHOWN days)
  const all = Object.values(latest.history).reduce(
    (sum, h) => ({
      sessions: sum.sessions + h.sessions,
      studyMs: sum.studyMs + h.studyMs,
      breaks: sum.breaks + h.breaks,
      breakMs: sum.breakMs + h.breakMs,
    }),
    { sessions: 0, studyMs: 0, breaks: 0, breakMs: 0 },
  );
  el('allTime').textContent =
    'Studied ' + formatMinutes(all.studyMs) + ' across ' + all.sessions +
    (all.sessions === 1 ? ' session' : ' sessions') + ', with ' + all.breaks +
    (all.breaks === 1 ? ' break' : ' breaks') + ' (' + formatMinutes(all.breakMs) + ').';

  // daily history, newest day first
  const days = Object.keys(latest.history).sort().reverse().slice(0, HISTORY_DAYS_SHOWN);
  const body = el('historyBody');
  body.textContent = '';
  for (const day of days) {
    const h = latest.history[day];
    const tr = document.createElement('tr');
    for (const text of [day, String(h.sessions), formatMinutes(h.studyMs), String(h.breaks), formatMinutes(h.breakMs)]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  el('historyEmpty').hidden = days.length > 0;
}

async function act(type, data) {
  el('siteError').textContent = '';
  try {
    latest = await call(type, data);
  } catch (e) {
    el('siteError').textContent = e.message;
    return false;
  } finally {
    render();
  }
  return true;
}

async function addSite() {
  const input = el('siteInput');
  const ok = await act('addSite', { text: input.value });
  if (ok) input.value = '';
}

el('breakLength').addEventListener('change', async () => {
  el('breakError').textContent = '';
  try {
    latest = await call('setBreakMinutes', { minutes: el('breakLength').value });
  } catch (e) {
    el('breakError').textContent = e.message;
  }
  render();
});

el('addBtn').addEventListener('click', addSite);
el('siteInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') addSite();
});

async function refresh() {
  try {
    latest = await call('status');
  } catch (e) {
    el('sessionLine').textContent = e.message;
    return;
  }
  render();
}
setInterval(refresh, 5000); // keeps the page right if a session ends while it is open
refresh();
