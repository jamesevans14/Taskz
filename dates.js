// Date helpers and the quick-add reader ("bins Tuesday 7pm every week nag 2h").
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const day = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = day(s); d.setDate(d.getDate() + n); return iso(d); };
export const today = () => iso(new Date());
const diff = (a, b) => Math.round((day(a) - day(b)) / 864e5);

function addMonths(s, n) {
  const d = day(s), want = d.getDate(), r = new Date(d.getFullYear(), d.getMonth() + n, 1);
  r.setDate(Math.min(want, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()));
  return iso(r);
}
// Same rules as private.next_date in setup.sql.
export function nextDate(anchor, rep, after) {
  if (rep === 'daily') return addDays(after, 1);
  if (rep === 'weekdays') { let d = addDays(after, 1); while ([0, 6].includes(day(d).getDay())) d = addDays(d, 1); return d; }
  if (rep === 'weekly' || rep === 'fortnightly') {
    const n = rep === 'weekly' ? 7 : 14;
    return addDays(anchor, n * (Math.floor(diff(after, anchor) / n) + 1));
  }
  for (let n = 1; ; n++) { const d = addMonths(anchor, n * (rep === 'monthly' ? 1 : 12)); if (d > after) return d; }
}

export function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`;
}
export function fmtDay(s) {
  const n = diff(s, today());
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  const o = { weekday: 'short', day: 'numeric', month: 'short' };
  if (day(s).getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
  return day(s).toLocaleDateString('en-GB', o);
}
export const REPEATS = { none: 'Never', daily: 'Every day', weekdays: 'Weekdays', weekly: 'Every week', fortnightly: 'Every 2 weeks', monthly: 'Every month', yearly: 'Every year' };
export function fmtNag(m) {
  if (m % 1440 === 0) return m === 1440 ? 'every day' : `every ${m / 1440} days`;
  if (m % 60 === 0) return m === 60 ? 'every hour' : `every ${m / 60} hours`;
  return `every ${m} min`;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FULL = DAYS.join('|'), ABBR = 'sun|mon|tues?|wed|thu(?:rs?)?|fri|sat';
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

export function parseQuick(text, people = [], base = null, now = new Date()) {
  const td = iso(now);
  const out = { title: '', due_date: undefined, due_time: null, repeat: 'none', nag_minutes: null, assigned_to: null };
  let s = ` ${text} `;
  const take = (re, fn) => { const m = s.match(re); if (m && fn(m) !== false) { s = s.replace(m[0], ' '); return true; } return false; };
  const end = '(?=\\s*$)';
  const weekday = w => { const i = DAYS.findIndex(d => d.startsWith(w.toLowerCase().slice(0, 3))); return addDays(td, ((i - day(td).getDay() + 7) % 7) || 7); };
  const mk = (d, mo, y) => {
    const guess = y ? (y < 100 ? 2000 + y : y) : now.getFullYear();
    const x = new Date(guess, mo, d);
    if (mo < 0 || mo > 11 || x.getMonth() !== mo || x.getDate() !== d) return false;
    out.due_date = !y && iso(x) < td ? iso(new Date(guess + 1, mo, d)) : iso(x);
  };
  const setTime = (h, m, ap) => {
    if (ap) { if (h < 1 || h > 12) return false; h = h % 12 + (/p/i.test(ap) ? 12 : 0); }
    if (h > 23 || m > 59) return false;
    out.due_time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  take(/\s@([\p{L}'-]+)/iu, m => {
    const p = people.filter(x => x.name.toLowerCase().startsWith(m[1].toLowerCase()));
    if (p.length !== 1) return false;
    out.assigned_to = p[0].user_id;
  });
  take(/\b(?:nag|nudge)(?:\s+(?:us|me))?(?:\s+(?:every\s+)?(?:(\d+)\s*(m|mins?|minutes?|h|hrs?|hours?|d|days?)|(daily|day|hourly|hour)))?(?=\s)/i, m => {
    if (!m[1] && !m[3] && s.slice(m.index + m[0].length).trim()) return false; // "nag about boiler" is a title
    if (m[1]) { const u = m[2][0].toLowerCase(); out.nag_minutes = Math.min(43200, Math.max(5, m[1] * (u === 'm' ? 1 : u === 'h' ? 60 : 1440))); }
    else out.nag_minutes = m[3] && /hour/i.test(m[3]) ? 60 : 1440;
  });
  take(new RegExp(`\\bevery\\s+(day|weekday|week|fortnight|2 weeks|month|year|${FULL}|${ABBR})s?(?=\\s)`, 'i'), m => {
    const w = m[1].toLowerCase();
    out.repeat = { day: 'daily', weekday: 'weekdays', week: 'weekly', fortnight: 'fortnightly', '2 weeks': 'fortnightly', month: 'monthly', year: 'yearly' }[w] || 'weekly';
    if (new RegExp(`^(${FULL}|${ABBR})$`).test(w)) { const d = weekday(w); out.due_date = addDays(d, -7) === td ? td : d; }
  }) || take(/\s(daily|weekly|fortnightly|monthly|yearly)(?=\s*$)/i, m => { out.repeat = m[1].toLowerCase(); });

  let at = null;
  take(/\bin\s+(\d+|an?)\s*(m|mins?|minutes?|h|hrs?|hours?)(?=\s)/i, m => {
    at = new Date(+now + (/a/i.test(m[1]) ? 1 : +m[1]) * (/^m/i.test(m[2]) ? 6e4 : 36e5));
    out.due_date = iso(at); setTime(at.getHours(), at.getMinutes());
  });
  if (!at) {
    take(/\b(?:(?:at|by)\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)(?=\s)/i, m => setTime(+m[1], +(m[2] || 0), m[3])) ||
    take(/\b(?:(?:at|by)\s+)?(\d{1,2}):(\d{2})(?=\s)/i, m => setTime(+m[1], +m[2])) ||
    take(/\b(?:(?:at|by)\s+)?(noon|midday)(?=\s)/i, () => setTime(12, 0)) ||
    take(/\bat\s+(\d{1,2})(?=\s*$|\s+(?:on|today|tomorrow|every|next|sun|mon|tue|wed|thu|fri|sat))/i, m => setTime(+m[1] < 8 && +m[1] > 0 ? +m[1] + 12 : +m[1], 0));
  }
  if (!out.due_date) {
    take(/\b(?:(?:by|for)\s+)?(today|tonight|tomorrow|tmrw|tmr)(?=\s)/i, m => { out.due_date = /^tod|^ton/i.test(m[1]) ? td : addDays(td, 1); }) ||
    take(/\bin\s+(\d+|a)\s+(day|week|month)s?(?=\s)/i, m => { const n = m[1] === 'a' ? 1 : +m[1]; if (n > 1000) return false; out.due_date = /month/i.test(m[2]) ? addMonths(td, n) : addDays(td, n * (/week/i.test(m[2]) ? 7 : 1)); }) ||
    take(new RegExp(`\\b(?:(?:on|by)\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}(?:\\s+(20\\d\\d))?(?=\\s)`, 'i'), m => mk(+m[1], MONTHS.indexOf(m[2].toLowerCase().slice(0, 3)), +m[3])) ||
    take(new RegExp(`\\b(?:(?:on|by)\\s+)?${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?=\\s)`, 'i'), m => mk(+m[2], MONTHS.indexOf(m[1].toLowerCase().slice(0, 3)))) ||
    take(new RegExp(`\\b(?:(?:on|by)\\s+)?(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?${end}`, 'i'), m => mk(+m[1], m[2] - 1, +m[3])) ||
    take(new RegExp(`\\b(?:(?:on|by|next|this)\\s+)*(${FULL})(?=\\s)`, 'i'), m => { out.due_date = weekday(m[1]); }) ||
    take(new RegExp(`\\b(?:on|by|next|this)\\s+(${ABBR})(?=\\s)`, 'i'), m => { out.due_date = weekday(m[1]); }) ||
    take(new RegExp(`\\s(${ABBR})${end}`, 'i'), m => { out.due_date = weekday(m[1]); }) ||
    take(/\s(anytime|someday|whenever)(?=\s)/i, () => { out.due_date = null; });
  }
  if (out.due_date === undefined && !base && !out.due_time && out.repeat === 'none') out.due_date = null; // plain to-do
  base = base || td;
  if (out.due_date === undefined) {
    out.due_date = base;
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (out.due_time && base === td && out.due_time <= hm) out.due_date = addDays(td, 1);
  }
  if (out.due_date === null && (out.repeat !== 'none' || out.due_time)) out.due_date = base;
  out.title = s.replace(/\s+/g, ' ').replace(/\s+(?:on|at|by)\s*$/i, '').trim();
  if (!out.title) out.title = text.trim();
  return out;
}
