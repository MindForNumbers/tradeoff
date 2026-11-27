/*
 * The weekly check-in reminder (iteration I5): users/{uid}.checkin = { day, time, enabled }.
 * Off unless the user applied it from the agent's card; removable in "Your rules". The extension
 * turns it into a weekly Chrome notification (chrome.alarms) that opens the dashboard's agent.
 * Pure, shared by the dashboard, the extension and the tests; firestore.rules checks the same shape.
 */

export const CHECKIN_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A clean { day, time, enabled }, or null if it isn't a valid check-in. */
export function parseCheckin(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (Object.keys(raw).some((k) => !['day', 'time', 'enabled'].includes(k))) return null;
  if (!CHECKIN_DAYS.includes(raw.day) || typeof raw.time !== 'string' || !TIME_RE.test(raw.time) || typeof raw.enabled !== 'boolean') return null;
  return { day: raw.day, time: raw.time, enabled: raw.enabled };
}

/** The next time (epoch ms, local time) the check-in is due, after `now`. */
export function nextCheckinTime(checkin, now = new Date()) {
  const [, hh, mm] = TIME_RE.exec(checkin.time);
  const target = CHECKIN_DAYS.indexOf(checkin.day);
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(hh), Number(mm), 0, 0);
  let add = (target - now.getDay() + 7) % 7;
  if (add === 0 && next <= now) add = 7;
  next.setDate(next.getDate() + add);
  return next.getTime();
}

/** "Every Sunday at 18:30". */
export const describeCheckin = (c) => `Every ${c.day[0].toUpperCase()}${c.day.slice(1)} at ${c.time}`;
