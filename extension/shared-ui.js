// shared-ui.js: small helpers used by the popup, settings page and blocked page.
import { describeSession, formatClock } from './logic.js';

// Sends a request to background.js and returns its answer (or throws its error).
export async function call(type, data = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...data });
  if (!res || !res.ok) throw new Error((res && res.error) || 'No answer from the extension.');
  return res;
}

// The line of text that shows where the timer is.
export function timerText(session, now) {
  const d = describeSession(session, now);
  if (!d) return '';
  if (d.mode === 'fixed') {
    return d.onBreak
      ? 'Break: ' + formatClock(d.remainingMs) + ' left (study timer paused at ' + formatClock(d.studyLeftMs) + ')'
      : 'Study time left: ' + formatClock(d.remainingMs);
  }
  if (d.mode === 'stopwatch') {
    return d.onBreak
      ? 'Break: ' + formatClock(d.remainingMs) + ' left (studied ' + formatClock(d.elapsedMs) + ' so far)'
      : 'Studied so far: ' + formatClock(d.elapsedMs);
  }
  return d.onBreak
    ? 'Pomodoro break: ' + formatClock(d.remainingMs) + ' left'
    : 'Pomodoro round ' + d.round + ': ' + formatClock(d.remainingMs) + ' left';
}

export function modeName(mode) {
  return { fixed: 'Fixed length', stopwatch: 'Stopwatch', pomodoro: 'Pomodoro' }[mode] || mode;
}
