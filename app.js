import { store, demo, applyShop } from './store.js';
import { iso, day, addDays, today, nextDate, fmtTime, fmtDay, fmtNag, REPEATS, parseQuick } from './dates.js';

const $ = s => document.querySelector(s);
const view = $('#view'), sheet = $('#sheet'), q = $('#q');
let me = null, people = [], tasks = [], tab = 'list', sel = today(), month = today().slice(0, 8) + '01', picked = false, quickWho = null, stats = null, shopping = null, period = 'week', offline = false, seenDay = today();

// Tiny element builder. Text is always set as text, never as HTML.
function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name);
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && !k.includes('-') && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat(Infinity).filter(x => x != null && x !== false));
  return e;
}
const slot = id => people.find(p => p.user_id === id)?.slot;
const nameOf = id => people.find(p => p.user_id === id)?.name;

let toastTimer;
function toast(msg, action, fn) {
  $('#toast').replaceChildren(msg, action ? h('button', { onclick: () => { $('#toast').replaceChildren(); fn(); } }, action) : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').replaceChildren(), action ? 6000 : 3500);
}
const explain = e => /PGRST202|schema cache|could not find the function/i.test(`${e?.code} ${e?.message}`) ? 'Supabase needs the latest update first. Run the newest update file in its SQL Editor.' : !navigator.onLine || /fetch|network|load failed/i.test(e?.message || '') ? 'No connection, so that wasn’t saved. Try again when you’re online.' : `That wasn’t saved: ${e?.message || 'unknown problem'}`;
async function act(fn, msg) {
  try { await fn(); await refresh(); if (msg) toast(msg); return true; }
  catch (e) { console.error(e); await refresh(); toast(explain(e)); return false; }
}

let loadNo = 0;
async function refresh() {
  const n = ++loadNo;
  try {
    const r = await store.load();
    if (n !== loadNo) return;
    ({ people, tasks, shopping } = r); offline = false;
  } catch (e) {
    if (n !== loadNo) return;
    console.error(e); offline = true;
    const c = store.cached?.();
    if (c) { shopping = c.shopping ?? shopping; if (!tasks.length) ({ people, tasks } = c); }
  }
  render();
}

/* ---------- Tasks ---------- */
const byDue = (a, b) => (a.due_date || '9').localeCompare(b.due_date || '9') || (a.due_time || '').localeCompare(b.due_time || '') || a.created_at.localeCompare(b.created_at);
function late(t) {
  if (t.done_at || !t.due_date) return false;
  const n = new Date(), T = iso(n);
  return t.due_date < T || (t.due_date === T && t.due_time && t.due_time < `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`);
}
function tickSvg() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', 'M3 8.5l3.2 3.2L13 4.8'); s.append(p); return s;
}
async function toggle(t) {
  const done = !t.done_at;
  t.done_at = done ? new Date().toISOString() : null; t.done_by = done ? me.id : null; render();
  const ok = await act(() => store.setDone(t.id, done));
  if (ok && done) toast(t.repeat !== 'none' ? 'Done. The next one is on the calendar.' : 'Done', 'Undo', () => act(() => store.setDone(t.id, false)));
}
function row(t, showDate) {
  const own = slot(t.done_at ? t.done_by : t.assigned_to), ghost = t.ghost;
  const when = [showDate && t.due_date && fmtDay(t.due_date), t.due_time && fmtTime(t.due_time)].filter(Boolean).join(', ');
  return h(`div.task${t.done_at ? '.done' : ''}`, {},
    h('button.tick', { role: 'checkbox', 'aria-checked': String(!!t.done_at), 'aria-label': `${t.title}, done`, disabled: ghost, style: ghost ? 'opacity:.35' : '', onclick: () => toggle(t) },
      h(`span.ring${own ? '.own' + own : ''}`, {}, tickSvg())),
    h('button.body', { onclick: () => show(t.id) },
      h('b', {}, t.title),
      h('span.meta', {},
        when && h(`span${late(t) && !ghost ? '.late' : ''}`, {}, when),
        t.done_at ? h(`span.who${own}`, {}, `Done by ${nameOf(t.done_by) || 'someone'}`) : own && h(`span.who${own}`, {}, nameOf(t.assigned_to)),
        !t.done_at && t.repeat !== 'none' && h('span', {}, ghost ? 'Upcoming repeat' : REPEATS[t.repeat]),
        !t.done_at && !ghost && t.nag_minutes && h('span', {}, `Nudges ${fmtNag(t.nag_minutes)}`),
        !t.done_at && !ghost && t.nudged_by && h(`span.who${slot(t.nudged_by)}`, {}, `${nameOf(t.nudged_by)} nudged this`),
        t.notes && h('span', {}, 'Has notes'))));
}
const group = (title, list, showDate, cls) => list.length ? [h(`h2${cls || ''}`, {}, title), ...list.map(t => row(t, showDate))] : [];

function listView() {
  const T = today(), open = tasks.filter(t => !t.done_at).sort(byDue);
  const doneToday = tasks.filter(t => t.done_at && iso(new Date(t.done_at)) === T);
  const td = open.filter(t => t.due_date === T), over = open.filter(t => t.due_date && t.due_date < T), wk = addDays(T, 7);
  const d = new Date(), left = td.length + over.length;
  return [
    h('h1', {}, d.toLocaleDateString('en-GB', { weekday: 'long' }), h('span', {}, `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${left ? `${left} due` : 'nothing due'}`)),
    ...group('Overdue', over, true, '.late'),
    ...group('Today', td),
    ...group('To do', open.filter(t => !t.due_date)),
    ...group('Next 7 days', open.filter(t => t.due_date > T && t.due_date <= wk), true),
    ...group('Later', open.filter(t => t.due_date > wk), true),
    ...group('Done today', doneToday),
    !tasks.length && h('p.note', {}, 'Add your first task below. It goes on your to-do list, or add a day like “bins Tuesday 7pm”.'),
  ];
}

/* ---------- Calendar ---------- */
function occurrences(from, to) { // real tasks plus upcoming repeats
  const map = {}, put = (d, t) => { if (d >= from && d <= to) (map[d] ||= []).push(t); };
  for (const t of tasks) {
    if (!t.due_date) continue;
    put(t.due_date, t);
    if (t.repeat === 'none' || t.done_at) continue;
    const T = today();
    let d = t.due_date > T ? t.due_date : T;
    while ((d = nextDate(t.repeat_anchor || t.due_date, t.repeat, d)) <= to) put(d, { ...t, due_date: d, ghost: true });
  }
  return map;
}
function calView() {
  const first = day(month), start = addDays(month, -((first.getDay() + 6) % 7));
  const last = iso(new Date(first.getFullYear(), first.getMonth() + 1, 0));
  const weeks = Math.ceil((day(last) - day(start)) / 864e5 / 7 + .01);
  const map = occurrences(start < sel ? start : sel, addDays(start, weeks * 7) > sel ? addDays(start, weeks * 7) : sel);
  const go = n => { month = iso(new Date(first.getFullYear(), first.getMonth() + n, 1)); sel = month === today().slice(0, 8) + '01' ? today() : month; picked = false; render(); };
  const cells = Array.from({ length: weeks * 7 }, (_, i) => {
    const d = addDays(start, i), ts = (map[d] || []).filter(t => !t.done_at);
    return h(`button.cell${d.slice(0, 7) !== month.slice(0, 7) ? '.out' : ''}${d === today() ? '.now' : ''}${d === sel ? '.sel' : ''}`,
      { 'aria-label': `${day(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${ts.length} to do`, 'aria-pressed': String(d === sel), onclick: () => { picked = !(picked && sel === d); sel = d; render(); hint(); } },
      h('span', {}, String(day(d).getDate())), h('div.pips', {}, ts.slice(0, 4).map(t => h(`u${slot(t.assigned_to) ? '.own' + slot(t.assigned_to) : ''}`))));
  });
  const list = (map[sel] || []).sort((a, b) => !!a.done_at - !!b.done_at || byDue(a, b));
  const yr = first.getFullYear();
  return [
    h('div.month', {}, h('h1', {}, first.toLocaleDateString('en-GB', { month: 'long' }), yr !== new Date().getFullYear() && h('small', {}, String(yr))),
      h('button', { 'aria-label': 'Previous month', onclick: () => go(-1) }, '‹'), h('button', { 'aria-label': 'Next month', onclick: () => go(1) }, '›')),
    h('div.grid', {}, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('i', {}, d)), cells),
    h('div.dayhead', {}, h('h2', {}, fmtDay(sel)), sel !== today() && h('button.link', { onclick: () => { sel = today(); picked = false; month = sel.slice(0, 8) + '01'; render(); hint(); } }, 'Back to today')),
    ...(list.length ? list.map(t => row(t)) : [h('p.note', {}, 'Nothing on this day.')]),
    ...group('To do', tasks.filter(t => !t.done_at && !t.due_date).sort(byDue)),
  ];
}

/* ---------- Settings and notifications ---------- */
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let status = null, sub = null, pushProblem = '';
// Remembers that this phone has reminders on, so Settings never falls back to the first-time button.
const pushOn = () => { try { return localStorage.getItem('both.push') === '1'; } catch { return !!sub; } };
const setPushOn = v => { try { v ? localStorage.setItem('both.push', '1') : localStorage.removeItem('both.push'); } catch { /* storage blocked */ } };
const subscribe = reg => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(status.vapid_public) });

async function syncPush() { // keep this phone's registration fresh each time the app opens
  if (demo) return;
  status = await store.status();
  if (!canPush) return;
  const reg = await navigator.serviceWorker.ready;
  let cur = await reg.pushManager.getSubscription();
  const key = cur?.options?.applicationServerKey;
  if (key && status.vapid_public && b64(key) !== status.vapid_public) { await cur.unsubscribe(); cur = null; }
  if (cur) setPushOn(true);
  pushProblem = '';
  if (!cur && pushOn()) { // the browser dropped it: quietly turn it back on
    if (Notification.permission !== 'granted') pushProblem = 'Reminders are blocked on this phone. Allow notifications for Both in your phone or browser settings, then turn them on again.';
    else if (status.vapid_public) {
      try { cur = await subscribe(reg); } catch (e) { console.error(e); pushProblem = `This phone lost its reminders and couldn’t reconnect: ${e.message}`; }
    }
  }
  if (cur) await store.savePush(cur);
  sub = cur;
}
async function turnOn() {
  try {
    if (await Notification.requestPermission() !== 'granted') return toast('Notifications are blocked for Both. Allow them in your phone’s settings, then try again.');
    status = await store.status();
    if (!status.vapid_public) return toast('The reminder sender hasn’t started yet. Wait two minutes, or check step 4 of the setup guide.');
    const reg = await navigator.serviceWorker.ready;
    sub = await reg.pushManager.getSubscription() || await subscribe(reg);
    await store.savePush(sub); setPushOn(true); pushProblem = ''; render(); toast('Reminders are on for this phone');
  } catch (e) { console.error(e); toast(`Couldn’t turn on reminders: ${e.message}`); }
}
async function turnOff() {
  setPushOn(false); pushProblem = '';
  if (sub) { try { await store.removePush(sub.endpoint); } catch (e) { console.error(e); } await sub.unsubscribe(); sub = null; }
}
let phoneOpen = false;
function setView() {
  const pickTheme = (t, m) => { themes.set(t, m); render(); };
  const look = h('section.set', {}, h('h2', {}, 'Colours'), h('p.note', {}, 'Just for this phone.'),
    h('div.themes', {}, themes.names.map(n => { const [bg, , ink, , , a, b] = themes.preview(n);
      return h('button', { 'aria-pressed': String(n === themes.theme), style: `background:${bg};color:${ink}`, onclick: () => pickTheme(n, themes.mode) }, h('i', { style: `background:linear-gradient(90deg,${a} 50%,${b} 50%)` }), n); })),
    h('div.seg', { role: 'group', 'aria-label': 'Light or dark' }, [['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('button', { 'aria-pressed': String(themes.mode === v), onclick: () => pickTheme(themes.theme, v) }, l))));
  const out = [h('h1', {}, 'Settings')];
  if (demo) return [...out, look, h('p.note', {}, 'This is the demo. Tasks stay on this device, and there are no reminders or sharing until Supabase is connected. The setup guide shows you how.')];
  const ago = status?.last_tick ? Math.round((Date.now() - new Date(status.last_tick)) / 6e4) : null;
  const healthy = ago != null && ago <= 15;
  const senderNote = status && h(`p.${healthy ? 'note' : 'err'}`, {}, healthy ? 'The reminder sender is running.' : ago == null ? 'The reminder sender hasn’t run yet. See step 4 of the setup guide.' : `The reminder sender last ran ${fmtDay(iso(new Date(status.last_tick))).toLowerCase()} at ${new Date(status.last_tick).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Check its logs in Supabase, and that the project isn’t paused.`);
  const on = pushOn() && !pushProblem;
  let push = null;
  if (!on) {
    push = !canPush ? [h('p.note', {}, isIOS ? 'On iPhone, add Both to your Home Screen first: tap Share, then Add to Home Screen. Open it from that icon and come back here.' : 'This browser can’t show reminders. Open Both in Chrome or Firefox.')]
      : [h(pushProblem ? 'p.err' : 'p.note', {}, pushProblem || 'Each phone turns these on once.'), h('button.main', { onclick: turnOn }, 'Turn on reminders')];
  }
  const sendTest = async () => { try { await store.sendTest(); toast(healthy ? 'Test sent. It should arrive in a few seconds.' : 'Test queued, but the reminder sender isn’t running, so it may not arrive.'); } catch (e) { toast(explain(e)); } };
  const phone = on && h('section.set', {}, h('details', { open: phoneOpen, ontoggle: e => { phoneOpen = e.target.open; } },
    h('summary', { style: 'min-height:44px;line-height:44px;font-weight:650;cursor:pointer' }, 'Reminders are on for this phone'), senderNote,
    h('div.acts', { style: 'margin-top:8px' }, h('button.main', { onclick: sendTest }, 'Send a test'),
      h('button.plain', { onclick: async () => { await turnOff(); render(); toast('Reminders are off for this phone'); } }, 'Turn off'))));
  const qs = h('input', { type: 'time', value: status?.quiet_start || '22:00' }), qe = h('input', { type: 'time', value: status?.quiet_end || '07:00' });
  const saveQ = async () => { if (!qs.value || !qe.value) return; try { await store.setQuiet(qs.value, qe.value); status.quiet_start = qs.value; status.quiet_end = qe.value; toast('Quiet hours saved'); } catch (e) { toast(explain(e)); } };
  qs.onchange = qe.onchange = saveQ;
  return [...out,
    push ? h('section.set', {}, h('h2', {}, 'Reminders'), ...push, senderNote) : !healthy && senderNote,
    look,
    h('section.set', {}, h('h2', {}, 'Quiet hours'), h('p.note', {}, 'Automatic nudges wait until these end. Set reminders, and nudges you send each other, still come through.'),
      h('div.two', {}, h('label', {}, 'From', qs), h('label', {}, 'Until', qe))),
    h('section.set', {}, h('h2', {}, 'Account'), h('p.note', {}, `Signed in as ${nameOf(me.id) || me.email}.`),
      h('button.plain', { onclick: async () => { await turnOff(); store.forget(); await store.signOut(); } }, 'Sign out')),
    phone].filter(Boolean);
}

/* ---------- Shopping ---------- */
async function shop(op) { // shows at once; the store sends it now, or later if there's no signal
  shopping = applyShop(shopping, op); render();
  try { await store.shop(op); } catch (e) { console.error(e); toast(`Saved on this phone, but not shared yet: ${e.message}`); }
  await refresh();
}
function addItems(text) {
  const names = text.split(/[,\n]/).map(x => x.trim().slice(0, 200)).filter(Boolean);
  const same = n => shopping.find(x => x.name.toLowerCase() === n.toLowerCase());
  const fresh = [], back = [], dup = [];
  for (const n of names) {
    const x = same(n);
    if (x) (x.got_at ? back : dup).push(x);
    else if (!fresh.some(f => f.name.toLowerCase() === n.toLowerCase())) fresh.push({ id: crypto.randomUUID(), name: n, added_by: me.id, created_at: new Date(Date.now() + fresh.length).toISOString(), got_at: null, got_by: null });
  }
  if (back.length) shop({ op: 'got', ids: back.map(x => x.id), at: null, by: null });
  if (fresh.length) shop({ op: 'add', rows: fresh });
  if (dup.length) toast(`${dup.map(x => x.name).join(', ')} ${dup.length > 1 ? 'are' : 'is'} already on the list`);
}
function removeItems(items, msg) {
  shop({ op: 'del', ids: items.map(x => x.id) });
  toast(msg, 'Undo', () => shop({ op: 'add', rows: items }));
}
function itemRow(x) {
  const own = x.got_at ? slot(x.got_by) : null;
  return h(`div.task.item${x.got_at ? '.done' : ''}`, {},
    h('button.pick', { role: 'checkbox', 'aria-checked': String(!!x.got_at), onclick: () => shop({ op: 'got', ids: [x.id], at: x.got_at ? null : new Date().toISOString(), by: x.got_at ? null : me.id }) },
      h('span.tick', {}, h(`span.ring${own ? '.own' + own : ''}`, {}, tickSvg())), h('span.body', {}, h('b', {}, x.name))),
    h('button.del', { 'aria-label': `Remove ${x.name}`, onclick: () => removeItems([x], `${x.name} removed`) }, '×'));
}
function shopView() {
  if (!shopping) return [h('h1', {}, 'Shopping'), h('p.note', {}, offline ? 'Connect once to load the shopping list.' : 'Nearly there: run update-3.sql in the Supabase SQL Editor, then reopen the app.')];
  const need = shopping.filter(x => !x.got_at).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const got = shopping.filter(x => x.got_at).sort((a, b) => b.got_at.localeCompare(a.got_at));
  return [h('h1', {}, 'Shopping', h('span', {}, need.length ? `${need.length} to get` : got.length ? 'Got everything' : 'Nothing on the list')),
    ...need.map(itemRow),
    ...(got.length ? [h('div.dayhead', {}, h('h2', {}, 'Got'), h('button.link', { onclick: () => removeItems(got, got.length > 1 ? `${got.length} items cleared` : '1 item cleared') }, 'Clear')), ...got.map(itemRow)] : []),
    !shopping.length && h('p.note', {}, 'Add items below. Use commas to add several at once.')];
}

/* ---------- Stats ---------- */
async function loadStats() {
  try { stats = await store.stats(); } catch (e) { console.error(e); stats = explain(e).replace('so that wasn’t saved. Try again', 'so stats can’t load. Try again').replace('That wasn’t saved', 'Couldn’t load stats'); }
  if (tab === 'stats') render();
}
function statsView() {
  const seg = h('div.seg', { role: 'group', 'aria-label': 'Period' }, [['week', 'This week'], ['month', 'This month'], ['all', 'All time']].map(([v, l]) => h('button', { 'aria-pressed': String(period === v), onclick: () => { period = v; render(); } }, l)));
  if (!Array.isArray(stats)) return [h('h1', {}, 'Stats'), h('p.note', { role: 'status' }, stats || 'Loading…')];
  const get = (p, k) => stats.find(x => x.user_id === p.user_id && x.period === period)?.[k] ?? 0;
  return [h('h1', {}, 'Stats'), seg, ...[['done', 'Tasks done'], ['added', 'Tasks added'], ['nudges', 'Nudges sent']].map(([k, label]) => {
    const max = Math.max(1, ...people.map(p => get(p, k)));
    return h('section.stat', {}, h('h2', {}, label), people.map(p => h('div.bar', {}, h('span', {}, p.name),
      h('div.track', {}, h(`div.fill.own${p.slot}`, { style: `width:${get(p, k) / max * 85}%` }), h('b', {}, String(get(p, k)))))));
  }), h('p.note', { style: 'margin-top:28px' }, 'Repeats count as added once, but as done every time. Deleted tasks don’t count.')];
}

/* ---------- Looking at a task ---------- */
const lowDay = d => fmtDay(d).replace(/^(Today|Tomorrow|Yesterday)$/, x => x.toLowerCase());
const ago = ts => { const m = Math.max(0, Math.round((Date.now() - new Date(ts)) / 6e4)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : lowDay(iso(new Date(ts))); };
function show(id) {
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  const other = people.find(p => p.user_id !== me.id), target = t.assigned_to ? people.find(p => p.user_id === t.assigned_to) : other;
  const remind = REMIND.find(([v]) => v === t.remind_before)?.[1];
  const facts = [
    ['Who', nameOf(t.assigned_to) || 'Either of you'],
    t.due_date && ['When', [fmtDay(t.due_date), t.due_time && fmtTime(t.due_time)].filter(Boolean).join(', ')],
    t.repeat !== 'none' && ['Repeats', REPEATS[t.repeat]],
    t.due_date && remind && !t.done_at && ['Reminder', remind],
    t.nag_minutes && !t.done_at && ['Auto nudge', `${fmtNag(t.nag_minutes)} until done`.replace(/^e/, 'E')],
    t.notes && ['Notes', t.notes],
    ['Added', `${nameOf(t.created_by) ? `By ${nameOf(t.created_by)}, ` : ''}${lowDay(iso(new Date(t.created_at)))}`],
    t.done_at && ['Done', `By ${nameOf(t.done_by) || 'someone'}, ${ago(t.done_at)}`],
  ].filter(Boolean);
  const canNudge = !t.done_at && target && target.user_id !== me.id;
  const nudge = canNudge && h('button.plain', { onclick: async e => {
    e.target.disabled = true;
    try {
      const r = await store.nudge(t.id);
      toast(r === 'recent' ? 'You nudged this less than a minute ago' : r === 'no_phone' ? `Marked as nudged, but ${target.name} hasn’t turned on reminders yet` : `${target.name} has been nudged`);
      sheet.close(); await refresh();
    } catch (x) { console.error(x); sheet.close(); toast(explain(x).replace('that wasn’t saved', 'the nudge wasn’t sent').replace('That wasn’t saved', 'Nudge not sent')); }
  } }, `Nudge ${target.name}`);
  sheet.replaceChildren(
    h('div.sheethead', {}, h('h3', {}, t.title), h('button.link', { onclick: () => edit(t) }, 'Edit')),
    ...(!t.done_at && t.nudged_by ? [h('p.nudged', {}, h(`span.ring.own${slot(t.nudged_by)}`), `${nameOf(t.nudged_by)} has nudged this task, ${ago(t.nudged_at)}`)] : []),
    h('dl', {}, facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('div.acts', {}, h('button.plain', { onclick: () => sheet.close() }, 'Close'), nudge, h('button.main', { onclick: () => { sheet.close(); toggle(t); } }, t.done_at ? 'Not done' : 'Done')));
  if (!sheet.open) sheet.showModal();
}

/* ---------- Add / edit sheet ---------- */
const REMIND = [['', 'No reminder'], [0, 'When it’s due'], [10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before']];
const options = (list, val) => list.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val ?? '') }, l));
function edit(t, openMore = !!(t.due_date || t.nag_minutes || t.notes || t.repeat !== 'none')) {
  const isNew = !t.id;
  let who = t.assigned_to ?? null;
  const f = {
    title: h('input', { value: t.title || '', maxLength: 300, required: true, enterKeyHint: 'done' }),
    date: h('input', { type: 'date', value: t.due_date || '' }), time: h('input', { type: 'time', value: t.due_time || '' }),
    repeat: h('select', {}, options(Object.entries(REPEATS), t.repeat || 'none')),
    remind: h('select', {}, options(REMIND, t.remind_before === undefined ? 0 : t.remind_before)),
    notes: h('textarea', { value: t.notes || '' }),
  };
  const nm = t.nag_minutes, unit = !nm ? 60 : nm % 1440 === 0 ? 1440 : nm % 60 === 0 ? 60 : 1;
  const mode = h('select', {}, options([['', 'Off'], ['1440', 'Every day'], ['x', 'Choose how often']], !nm ? '' : nm === 1440 ? '1440' : 'x'));
  const num = h('input', { type: 'number', inputMode: 'numeric', min: 1, max: 999, value: nm ? nm / unit : 2, 'aria-label': 'How many' });
  const un = h('select', { 'aria-label': 'Minutes, hours or days' }, options([[1, 'minutes'], [60, 'hours'], [1440, 'days']], unit));
  const custom = h('div.two', { style: 'margin:-4px 0 14px' }, num, un);
  const showCustom = () => custom.hidden = mode.value !== 'x'; mode.onchange = showCustom; showCustom();
  const seg = h('div.seg', { role: 'group', 'aria-label': 'Who' });
  const drawSeg = () => seg.replaceChildren(...[{ user_id: null, name: 'Either' }, ...people].map(p => h('button', { type: 'button', 'aria-pressed': String(who === p.user_id), onclick: () => { who = p.user_id; drawSeg(); } }, p.name)));
  drawSeg();
  const err = h('p.err', { role: 'alert' });
  let armed = false;
  const del = !isNew && h('button.plain.danger', { type: 'button', onclick: async e => {
    if (!armed) { armed = true; e.target.textContent = 'Tap again to delete'; return; }
    sheet.close(); act(() => store.remove(t.id), 'Deleted');
  } }, 'Delete');
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    const nag = mode.value === '' ? null : mode.value === 'x' ? Math.round(+num.value * +un.value) : 1440;
    if (!f.title.value.trim()) return err.textContent = 'Give the task a name.';
    if (nag !== null && !(nag >= 5 && nag <= 43200)) return err.textContent = 'Nudges can be anywhere from every 5 minutes to every 30 days.';
    const date = f.date.value || (f.time.value || f.repeat.value !== 'none' ? today() : null);
    sheet.close();
    if (isNew) { q.value = ''; quickWho = null; drawWho(); hint(); }
    act(() => store.save({ id: t.id, title: f.title.value.trim(), notes: f.notes.value.trim(), due_date: date, due_time: f.time.value || null, assigned_to: who, repeat: f.repeat.value, remind_before: f.remind.value === '' ? null : +f.remind.value, nag_minutes: nag }), isNew ? 'Added' : 'Saved');
  } },
    h('label', {}, 'Task', f.title),
    h('div.field', {}, 'Who', seg),
    h('details', { open: openMore }, h('summary', {}, 'More options'),
      h('div.two', {}, h('label', {}, 'Day', f.date), h('label', {}, 'Time', f.time)),
      h('div.two', {}, h('label', {}, 'Repeat', f.repeat), h('label', {}, 'Remind', f.remind)),
      h('label', {}, 'Nudge automatically until it’s done', mode), custom,
      h('label', {}, 'Notes', f.notes)), err,
    h('div.acts', {}, del, h('button.plain', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), h('button.main', {}, isNew ? 'Add' : 'Save')));
  sheet.replaceChildren(form); if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0;
  isNew && !t.title ? f.title.focus() : document.activeElement?.blur();
}
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

/* ---------- Quick add ---------- */
const parsed = () => { const p = parseQuick(q.value, people, tab === 'cal' && picked ? sel : null); return { ...p, assigned_to: p.assigned_to || quickWho, remind_before: 0, notes: '' }; };
function hint() {
  if (!q.value.trim() || tab === 'shop') return $('#hint').replaceChildren();
  const p = parsed();
  $('#hint').replaceChildren([p.due_date ? fmtDay(p.due_date) : 'To-do list', p.due_time && fmtTime(p.due_time), p.repeat !== 'none' && REPEATS[p.repeat].toLowerCase(), p.assigned_to && `for ${nameOf(p.assigned_to)}`, p.nag_minutes && `auto nudge ${fmtNag(p.nag_minutes)}`].filter(Boolean).join(', '));
}
function drawWho() { // tap to go round: either, person 1, person 2
  const p = people.find(x => x.user_id === quickWho);
  $('#who').setAttribute('aria-label', `For ${p ? p.name : 'either of you'}. Tap to change.`);
  $('#who').replaceChildren(h(`span.ring${p ? '.own' + p.slot : ''}`, {}, h('b', {}, p ? p.name[0].toUpperCase() : people.map(x => x.name[0].toUpperCase()).join(''))));
}
$('#who').onclick = () => {
  const ids = [null, ...people.map(p => p.user_id)];
  quickWho = ids[(ids.indexOf(quickWho) + 1) % ids.length]; drawWho(); hint();
  toast(quickWho ? `For ${nameOf(quickWho)}` : 'For either of you');
};
$('#more').onclick = () => edit(parsed(), true);
q.addEventListener('input', hint);
$('#quick').addEventListener('submit', async e => {
  e.preventDefault();
  if (!q.value.trim()) return q.focus();
  if (tab === 'shop') { if (!shopping) return; const v = q.value; q.value = ''; return addItems(v); }
  const text = q.value, p = parsed();
  const who = quickWho;
  q.value = ''; quickWho = null; drawWho(); hint();
  if (!await act(() => store.save(p), p.due_date ? `Added for ${lowDay(p.due_date)}` : 'Added to your to-do list') && !q.value) { q.value = text; quickWho = who; drawWho(); hint(); }
});

/* ---------- Shell ---------- */
function render() {
  if (!me) return;
  const adding = tab === 'list' || tab === 'cal' || (tab === 'shop' && !!shopping);
  $('#who').hidden = $('#more').hidden = tab === 'shop';
  q.setAttribute('aria-label', tab === 'shop' ? 'Add to the shopping list' : 'Add a task');
  $('#bar').hidden = false; $('#menu').hidden = false; $('#quick').hidden = !adding; $('#hint').hidden = !adding;
  q.placeholder = tab === 'shop' ? 'Milk, eggs, bread' : tab === 'cal' && picked ? `Add to ${fmtDay(sel)}` : 'Add a to-do';
  drawWho();
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  const y = scrollY;
  view.replaceChildren(...[offline && h('p.banner', {}, tab === 'shop' ? 'You’re offline. Keep going: shopping changes are saved on this phone and shared when you’re back online.' : 'You’re offline. This is the last saved list, and changes won’t save yet.'),
    demo && tab === 'list' && h('p.banner', {}, 'Demo with made-up tasks. Try adding or ticking one.'),
    ...{ list: listView, cal: calView, shop: shopView, stats: statsView, set: setView }[tab]()].filter(Boolean));
  scrollTo(0, y);
}
const closeMenu = () => { $('#menulist').hidden = true; $('#menubtn').setAttribute('aria-expanded', 'false'); };
$('#menubtn').onclick = e => { e.stopPropagation(); const open = $('#menulist').hidden; $('#menulist').hidden = !open; $('#menubtn').setAttribute('aria-expanded', String(open)); };
document.addEventListener('click', closeMenu);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = async () => {
  tab = b.dataset.tab; picked = false; closeMenu(); render(); scrollTo(0, 0); hint();
  if (tab === 'stats') loadStats();
  if (tab === 'set' && !demo) { try { await syncPush(); } catch (e) { console.error(e); } if (tab === 'set') render(); }
});
function loginView() {
  $('#bar').hidden = true; $('#menu').hidden = true; sheet.open && sheet.close();
  const email = h('input', { type: 'email', autocomplete: 'username', required: true }), pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const err = h('p.err', { role: 'alert' }), btn = h('button.main', {}, 'Sign in');
  view.replaceChildren(h('form.login', { onsubmit: async e => {
    e.preventDefault(); btn.disabled = true; err.textContent = '';
    try { await store.signIn(email.value.trim(), pw.value); }
    catch (x) { err.textContent = /invalid login/i.test(x.message) ? 'That email and password don’t match. Check them and try again.' : `Couldn’t sign in: ${x.message}`; }
    btn.disabled = false;
  } }, h('h1', {}, 'Both', h('span', {}, 'Your shared list and calendar')), h('label', {}, 'Email', email), h('label', {}, 'Password', pw), err, btn));
}
async function enter(user) {
  if (user && me?.id === user.id) return;
  store.unwatch?.();
  me = user;
  if (!me) { people = []; tasks = []; shopping = null; stats = null; quickWho = null; tab = 'list'; return loginView(); }
  const c = store.cached?.(); if (c) { ({ people, tasks, shopping } = c); render(); }
  await refresh();
  if (!offline && !people.length) return view.replaceChildren(h('p.banner', {}, 'You’re signed in, but this account isn’t one of the two on the list. Check the emails at the top of setup.sql and run it again.'), h('button.plain', { onclick: () => store.signOut() }, 'Sign out'));
  let timer; store.watch(() => { clearTimeout(timer); timer = setTimeout(refresh, 150); });
  syncPush().catch(e => console.error(e));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) { if (seenDay !== today()) { if (sel === seenDay) { sel = today(); month = sel.slice(0, 8) + '01'; } seenDay = today(); } refresh(); } });
addEventListener('online', () => me && refresh());
setInterval(() => { if (me && !document.hidden && !sheet.open && tab !== 'set') render(); }, 60000);
setInterval(() => { if (me && !document.hidden && !sheet.open && (offline || store.waiting?.())) refresh(); }, 15000); // keep trying until back online
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.error(e));
store.onAuth(enter);
enter(await store.session());
