import { store, demo } from './store.js';
import { iso, day, addDays, today, nextDate, fmtTime, fmtDay, fmtNag, REPEATS, parseQuick } from './dates.js';

const $ = s => document.querySelector(s);
const view = $('#view'), sheet = $('#sheet'), q = $('#q');
let me = null, people = [], tasks = [], tab = 'list', sel = today(), month = today().slice(0, 8) + '01', offline = false, seenDay = today();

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
  e.append(...kids.flat().filter(x => x != null && x !== false));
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
const explain = e => !navigator.onLine || /fetch|network|load failed/i.test(e?.message || '') ? 'No connection, so that wasn’t saved. Try again when you’re online.' : `That wasn’t saved: ${e?.message || 'unknown problem'}`;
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
    ({ people, tasks } = r); offline = false;
  } catch (e) {
    if (n !== loadNo) return;
    console.error(e); offline = true;
    const c = store.cached?.(); if (c && !tasks.length) ({ people, tasks } = c);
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
    h('button.body', { onclick: () => edit(ghost ? tasks.find(x => x.id === t.id) : t) },
      h('b', {}, t.title),
      h('span.meta', {},
        when && h(`span${late(t) && !ghost ? '.late' : ''}`, {}, when),
        t.done_at ? h(`span.who${own}`, {}, `Done by ${nameOf(t.done_by) || 'someone'}`) : own && h(`span.who${own}`, {}, nameOf(t.assigned_to)),
        !t.done_at && t.repeat !== 'none' && h('span', {}, ghost ? 'Upcoming repeat' : REPEATS[t.repeat]),
        !t.done_at && !ghost && t.nag_minutes && h('span', {}, `Nudges ${fmtNag(t.nag_minutes)}`),
        t.notes && h('span', {}, 'Has notes'))));
}
const group = (title, list, showDate, cls) => list.length ? [h(`h2${cls || ''}`, {}, title), ...list.map(t => row(t, showDate))] : [];

function listView() {
  const T = today(), open = tasks.filter(t => !t.done_at).sort(byDue);
  const doneToday = tasks.filter(t => t.done_at && iso(new Date(t.done_at)) === T);
  const td = open.filter(t => t.due_date === T), over = open.filter(t => t.due_date && t.due_date < T), wk = addDays(T, 7);
  const d = new Date(), left = td.length + over.length;
  return [
    h('h1', {}, d.toLocaleDateString('en-GB', { weekday: 'long' }), h('span', {}, `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${left ? `${left} to do` : 'nothing left to do'}`)),
    ...group('Overdue', over, true, '.late'),
    ...group('Today', td),
    ...group('Next 7 days', open.filter(t => t.due_date > T && t.due_date <= wk), true),
    ...group('Any time', open.filter(t => !t.due_date)),
    ...group('Later', open.filter(t => t.due_date > wk), true),
    ...group('Done today', doneToday),
    !tasks.length && h('p.note', {}, 'Add your first task below. Try “bins Tuesday 7pm”.'),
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
  const go = n => { month = iso(new Date(first.getFullYear(), first.getMonth() + n, 1)); sel = month === today().slice(0, 8) + '01' ? today() : month; render(); };
  const cells = Array.from({ length: weeks * 7 }, (_, i) => {
    const d = addDays(start, i), ts = (map[d] || []).filter(t => !t.done_at);
    return h(`button.cell${d.slice(0, 7) !== month.slice(0, 7) ? '.out' : ''}${d === today() ? '.now' : ''}${d === sel ? '.sel' : ''}`,
      { 'aria-label': `${day(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${ts.length} to do`, 'aria-pressed': String(d === sel), onclick: () => { sel = d; render(); } },
      h('span', {}, String(day(d).getDate())), h('div.pips', {}, ts.slice(0, 4).map(t => h(`u${slot(t.assigned_to) ? '.own' + slot(t.assigned_to) : ''}`))));
  });
  const list = (map[sel] || []).sort((a, b) => !!a.done_at - !!b.done_at || byDue(a, b));
  return [
    h('div.month', {}, h('h1', {}, first.toLocaleDateString('en-GB', { month: 'long', year: first.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })),
      h('div', {}, h('button', { 'aria-label': 'Previous month', onclick: () => go(-1) }, '‹'), h('button', { onclick: () => { sel = today(); month = sel.slice(0, 8) + '01'; render(); } }, 'Today'), h('button', { 'aria-label': 'Next month', onclick: () => go(1) }, '›'))),
    h('div.grid', {}, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('i', {}, d)), cells),
    h('h2', {}, fmtDay(sel)),
    ...(list.length ? list.map(t => row(t)) : [h('p.note', {}, 'Nothing on this day. Add something below.')]),
  ];
}

/* ---------- Settings and notifications ---------- */
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let status = null, sub = null;

async function syncPush() { // keep this phone's registration fresh each time the app opens
  if (demo) return;
  status = await store.status();
  if (!canPush) return;
  const reg = await navigator.serviceWorker.ready;
  sub = await reg.pushManager.getSubscription();
  if (sub && status.vapid_public && b64(sub.options.applicationServerKey) !== status.vapid_public) { await sub.unsubscribe(); sub = null; }
  if (sub) await store.savePush(sub);
}
async function turnOn() {
  try {
    if (await Notification.requestPermission() !== 'granted') return toast('Notifications are blocked for Both. Allow them in your phone’s settings, then try again.');
    status = await store.status();
    if (!status.vapid_public) return toast('The reminder sender hasn’t started yet. Wait two minutes, or check step 4 of the setup guide.');
    const reg = await navigator.serviceWorker.ready;
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(status.vapid_public) });
    await store.savePush(sub); render(); toast('Reminders are on for this phone');
  } catch (e) { console.error(e); toast(`Couldn’t turn on reminders: ${e.message}`); }
}
async function turnOff() {
  if (sub) { try { await store.removePush(sub.endpoint); } catch (e) { console.error(e); } await sub.unsubscribe(); sub = null; }
}
function setView() {
  const out = [h('h1', {}, 'Settings')];
  if (demo) return [...out, h('p.note', {}, 'This is the demo. Tasks stay on this device, and there are no reminders or sharing until Supabase is connected. The setup guide shows you how.')];
  const ago = status?.last_tick ? Math.round((Date.now() - new Date(status.last_tick)) / 6e4) : null;
  const healthy = ago != null && ago <= 15;
  let push;
  if (sub) push = [h('p.note', {}, 'Reminders are on for this phone.'),
    h('div.acts', {}, h('button.main', { onclick: async () => { try { await store.sendTest(); toast('Test sent. It arrives within about a minute.'); } catch (e) { toast(explain(e)); } } }, 'Send a test'),
      h('button.plain', { onclick: async () => { await turnOff(); render(); toast('Reminders are off for this phone'); } }, 'Turn off'))];
  else if (!canPush) push = [h('p.note', {}, isIOS ? 'On iPhone, add Both to your Home Screen first: tap Share, then Add to Home Screen. Open it from that icon and come back here.' : 'This browser can’t show reminders. Open Both in Chrome.')];
  else push = [h('p.note', {}, 'Each phone turns these on once.'), h('button.main', { onclick: turnOn }, 'Turn on reminders')];
  const qs = h('input', { type: 'time', value: status?.quiet_start || '22:00' }), qe = h('input', { type: 'time', value: status?.quiet_end || '07:00' });
  const saveQ = async () => { if (!qs.value || !qe.value) return; try { await store.setQuiet(qs.value, qe.value); status.quiet_start = qs.value; status.quiet_end = qe.value; toast('Quiet hours saved'); } catch (e) { toast(explain(e)); } };
  qs.onchange = qe.onchange = saveQ;
  return [...out,
    h('section.set', {}, h('h2', {}, 'Reminders'), ...push,
      status && h(`p.${healthy ? 'note' : 'err'}`, {}, healthy ? 'The reminder sender is running.' : ago == null ? 'The reminder sender hasn’t run yet. See step 4 of the setup guide.' : `The reminder sender last ran ${fmtDay(iso(new Date(status.last_tick))).toLowerCase()}. Check that your Supabase project isn’t paused.`)),
    h('section.set', {}, h('h2', {}, 'Quiet hours'), h('p.note', {}, '“Not done yet” nudges wait until these end. Reminders you set for an exact time still come through.'),
      h('div.two', {}, h('label', {}, 'From', qs), h('label', {}, 'Until', qe))),
    h('section.set', {}, h('h2', {}, 'Account'), h('p.note', {}, `Signed in as ${nameOf(me.id) || me.email}.`),
      h('button.plain', { onclick: async () => { await turnOff(); store.forget(); await store.signOut(); } }, 'Sign out'))];
}

/* ---------- Add / edit sheet ---------- */
const REMIND = [['', 'No reminder'], [0, 'When it’s due'], [10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before']];
const options = (list, val) => list.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val ?? '') }, l));
function edit(t) {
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
    if (isNew) { q.value = ''; hint(); }
    act(() => store.save({ id: t.id, title: f.title.value.trim(), notes: f.notes.value.trim(), due_date: date, due_time: f.time.value || null, assigned_to: who, repeat: f.repeat.value, remind_before: f.remind.value === '' ? null : +f.remind.value, nag_minutes: nag }), isNew ? 'Added' : 'Saved');
  } },
    h('label', {}, 'Task', f.title),
    h('div.field', {}, 'Who', seg),
    h('div.two', {}, h('label', {}, 'Day', f.date), h('label', {}, 'Time', f.time)),
    h('div.two', {}, h('label', {}, 'Repeat', f.repeat), h('label', {}, 'Remind', f.remind)),
    h('label', {}, 'Nudge both phones until it’s done', mode), custom,
    h('label', {}, 'Notes', f.notes), err,
    h('div.acts', {}, del, h('button.plain', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), h('button.main', {}, isNew ? 'Add' : 'Save')));
  sheet.replaceChildren(form); sheet.showModal();
  if (!isNew) document.activeElement?.blur();
}
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

/* ---------- Quick add ---------- */
const parsed = () => ({ ...parseQuick(q.value, people, tab === 'cal' ? sel : today()), remind_before: 0, notes: '' });
function hint() {
  if (!q.value.trim()) return $('#hint').replaceChildren();
  const p = parsed();
  const bits = [p.due_date ? fmtDay(p.due_date) : 'Any time', p.due_time && fmtTime(p.due_time), p.repeat !== 'none' && REPEATS[p.repeat].toLowerCase(), p.assigned_to && nameOf(p.assigned_to), p.nag_minutes && `nudge ${fmtNag(p.nag_minutes)}`].filter(Boolean);
  $('#hint').replaceChildren(h('span', {}, bits.join(', ')), h('button', { type: 'button', onclick: () => edit(parsed()) }, 'More options'));
}
q.addEventListener('input', hint);
$('#quick').addEventListener('submit', async e => {
  e.preventDefault();
  if (!q.value.trim()) return q.focus();
  const text = q.value, p = parsed();
  q.value = ''; hint();
  if (!await act(() => store.save(p), `Added for ${p.due_date ? fmtDay(p.due_date).replace(/^(Today|Tomorrow|Yesterday)$/, s => s.toLowerCase()) : 'any time'}`) && !q.value) { q.value = text; hint(); }
});

/* ---------- Shell ---------- */
function render() {
  if (!me) return;
  $('#bar').hidden = false; $('#quick').hidden = tab === 'set'; $('#hint').hidden = tab === 'set';
  q.placeholder = tab === 'cal' ? `Add to ${fmtDay(sel)}` : 'Bins Tuesday 7pm';
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  const y = scrollY;
  view.replaceChildren(...[offline && h('p.banner', {}, 'You’re offline. This is the last saved list, and changes won’t save yet.'),
    demo && tab === 'list' && h('p.banner', {}, 'Demo with made-up tasks. Try adding or ticking one.'),
    ...{ list: listView, cal: calView, set: setView }[tab]()].filter(Boolean));
  scrollTo(0, y);
}
document.querySelectorAll('nav button').forEach(b => b.onclick = async () => {
  tab = b.dataset.tab; render(); scrollTo(0, 0); hint();
  if (tab === 'set' && !demo) { try { await syncPush(); } catch (e) { console.error(e); } if (tab === 'set') render(); }
});
function loginView() {
  $('#bar').hidden = true; sheet.open && sheet.close();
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
  if (!me) { people = []; tasks = []; return loginView(); }
  const c = store.cached?.(); if (c) { ({ people, tasks } = c); render(); }
  await refresh();
  if (!offline && !people.length) return view.replaceChildren(h('p.banner', {}, 'You’re signed in, but this account isn’t one of the two on the list. Check the emails at the top of setup.sql and run it again.'), h('button.plain', { onclick: () => store.signOut() }, 'Sign out'));
  let timer; store.watch(() => { clearTimeout(timer); timer = setTimeout(refresh, 150); });
  syncPush().catch(e => console.error(e));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) { if (seenDay !== today()) { if (sel === seenDay) { sel = today(); month = sel.slice(0, 8) + '01'; } seenDay = today(); } refresh(); } });
addEventListener('online', () => me && refresh());
setInterval(() => { if (me && !document.hidden && !sheet.open && tab !== 'set') render(); }, 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.error(e));
store.onAuth(enter);
enter(await store.session());
