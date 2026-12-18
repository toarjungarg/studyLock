// popup.js: the small window that opens when the extension's icon is clicked.
import {
  BREAK_MINUTES,
  FIXED_PRESET_MINUTES,
  POMODORO_WORK_MINUTES,
  POMODORO_SHORT_BREAK_MINUTES,
  POMODORO_LONG_BREAK_MINUTES,
  POMODOROS_BEFORE_LONG_BREAK,
  describeSession,
  localDayKey,
  emptyDay,
  formatClock,
  formatMinutes,
  parseMinutes,
} from './logic.js';
import { call, timerText, modeName } from './shared-ui.js';

const REFRESH_SECONDS = 3; // how often to ask the extension for the real state
const DEFAULT_PRESET_INDEX = 1; // which preset is selected at first (the 45 minute one)

const el = (id) => document.getElementById(id);
let latest = null; // last answer from background.js
let chosenMode = 'fixed';
let chosenMinutes = FIXED_PRESET_MINUTES[DEFAULT_PRESET_INDEX];

const MODE_HELP = {
  fixed: 'Pick how long to study. Sites stay blocked until the time is up.',
  stopwatch: 'Counts up until you end it. Sites stay blocked the whole time.',
  pomodoro:
    POMODORO_WORK_MINUTES + ' min of study, then a ' + POMODORO_SHORT_BREAK_MINUTES + ' min break. After every ' +
    POMODOROS_BEFORE_LONG_BREAK + ' rounds the break is ' + POMODORO_LONG_BREAK_MINUTES + ' min.',
};

function showError(message) {
  el('error').textContent = message || '';
}

// Runs a request, shows any error, and redraws with the new state.
async function act(type, data) {
  showError('');
  try {
    latest = await call(type, data);
  } catch (e) {
    showError(e.message);
  }
  render();
}

function buildIdleControls() {
  const modes = el('modes');
  modes.textContent = '';
  for (const mode of ['fixed', 'stopwatch', 'pomodoro']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = modeName(mode);
    b.className = 'secondary' + (mode === chosenMode ? ' selected' : '');
    b.addEventListener('click', () => {
      chosenMode = mode;
      buildIdleControls();
    });
    modes.appendChild(b);
  }
  el('modeHelp').textContent = MODE_HELP[chosenMode];
  el('fixedControls').hidden = chosenMode !== 'fixed';

  const presets = el('presets');
  presets.textContent = '';
  for (const minutes of FIXED_PRESET_MINUTES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = minutes + ' min';
    b.className = 'secondary' + (minutes === chosenMinutes && !el('customMinutes').value ? ' selected' : '');
    b.addEventListener('click', () => {
      chosenMinutes = minutes;
      el('customMinutes').value = '';
      buildIdleControls();
    });
    presets.appendChild(b);
  }
}

function render() {
  if (!latest) return;
  const session = latest.session;
  const now = Date.now();
  const d = describeSession(session, now);

  el('idleView').hidden = !!session;
  el('activeView').hidden = !session;

  const pill = el('pill');
  pill.className = 'status-pill' + (session ? (d.onBreak ? ' brk' : ' on') : '');
  pill.textContent = session ? (d.onBreak ? 'On a break' : 'Study mode on') : 'Off';

  if (session) {
    el('modeLine').textContent = modeName(session.mode);
    const big = d.mode === 'stopwatch' && !d.onBreak ? d.elapsedMs : d.remainingMs;
    el('bigTimer').textContent = formatClock(big);
    const breakLength = latest.settings ? latest.settings.breakMinutes : BREAK_MINUTES;
    el('breakBtn').textContent = 'Take a ' + breakLength + ' min break';
    el('breakBtn').hidden = d.onBreak || d.mode === 'pomodoro';
    el('endBreakBtn').hidden = !d.onBreak;
    el('endBreakBtn').textContent = d.mode === 'pomodoro' ? 'Skip break' : 'End break early';
    // While studying, show the mode name. On a break, show the break line
    // (it also says where the study timer is paused).
    el('modeLine').textContent = d.onBreak ? timerText(session, now) : modeName(session.mode);
  }

  const today = (latest.history && latest.history[localDayKey(now)]) || emptyDay();
  el('today').textContent =
    'Today: ' + today.sessions + (today.sessions === 1 ? ' session' : ' sessions') +
    ', studied ' + formatMinutes(today.studyMs) +
    ', ' + today.breaks + (today.breaks === 1 ? ' break' : ' breaks') +
    ' (' + formatMinutes(today.breakMs) + ')';

  // A countdown that just ran out: ask for the new state.
  if (session && session.phaseEndsAt !== null && session.phaseEndsAt - now <= 0) refresh();
}

async function refresh() {
  try {
    latest = await call('status');
  } catch (e) {
    showError(e.message);
    return;
  }
  render();
}

el('startBtn').addEventListener('click', () => {
  let minutes = chosenMinutes;
  const typed = el('customMinutes').value;
  if (chosenMode === 'fixed' && typed !== '') {
    minutes = parseMinutes(typed);
    if (minutes === null) {
      showError('Type a whole number of minutes, from 1 to 600.');
      return;
    }
  }
  act('startSession', { mode: chosenMode, minutes });
});
el('customMinutes').addEventListener('input', buildIdleControls);
el('breakBtn').addEventListener('click', () => act('startBreak'));
el('endBreakBtn').addEventListener('click', () => act('endBreak'));
el('endModeBtn').addEventListener('click', () => {
  // Ending study mode needs the typed sentence, which lives on the blocked page.
  chrome.tabs.create({ url: chrome.runtime.getURL('blocked.html') });
  window.close();
});
el('settingsLink').addEventListener('click', () => chrome.runtime.openOptionsPage());

buildIdleControls();
setInterval(render, 1000);
setInterval(refresh, REFRESH_SECONDS * 1000);
refresh();
