// Where tasks live: Supabase when config.js is filled in, otherwise a one-device demo.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { nextDate, today, addDays } from './dates.js';

export const demo = !SUPABASE_URL || !SUPABASE_KEY;
const FIELDS = ['title', 'notes', 'due_date', 'due_time', 'assigned_to', 'repeat', 'remind_before', 'nag_minutes'];
const pick = t => Object.fromEntries(FIELDS.filter(k => k in t).map(k => [k, t[k]]));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

// Shopping changes. The same rules update the screen, the offline copy and the demo.
export function applyShop(list, op) {
  if (op.op === 'add') return [...list, ...op.rows.filter(r => !list.some(x => x.id === r.id))];
  if (op.op === 'got') return list.map(x => op.ids.includes(x.id) ? { ...x, got_at: op.at, got_by: op.by } : x);
  return list.filter(x => !op.ids.includes(x.id));
}
const noSignal = e => !navigator.onLine || /fetch|network|load failed|timed? ?out|abort/i.test(e?.message || '');

function demoStore() {
  const people = [{ user_id: 'a', name: 'Alex', slot: 1 }, { user_id: 'b', name: 'Sam', slot: 2 }];
  const T = today(), base = { notes: '', due_time: null, assigned_to: null, repeat: 'none', remind_before: 0, nag_minutes: null, done_at: null, done_by: null, next_id: null, nudged_by: null, nudged_at: null, auto: false };
  const mk = o => ({ ...base, id: crypto.randomUUID(), created_at: new Date().toISOString(), created_by: 'a', ...o, repeat_anchor: o.due_date });
  let tasks = read('both.demo', null) || [
    mk({ title: 'Call the plumber back', due_date: addDays(T, -1), nag_minutes: 1440 }),
    mk({ title: 'Put the washing out', due_date: T, created_by: 'b', assigned_to: 'b' }),
    mk({ title: 'Feed the cat', due_date: T, due_time: '18:30', repeat: 'daily', nag_minutes: 60 }),
    mk({ title: 'Buy stamps', due_date: T, done_at: new Date().toISOString(), done_by: 'a' }),
    mk({ title: 'Bins out', due_date: addDays(T, 3), due_time: '19:00', repeat: 'weekly', assigned_to: 'a' }),
    mk({ title: 'Dentist', due_date: addDays(T, 5), due_time: '09:30', assigned_to: 'b' }),
    mk({ title: 'Clean up office desk', due_date: null }),
    mk({ title: 'Renew passports', due_date: null, assigned_to: 'b', nudged_by: 'a', nudged_at: new Date().toISOString() }),
    mk({ title: 'Fix the shelf', due_date: null, done_at: new Date().toISOString(), done_by: 'b', created_by: 'b' }),
  ];
  const save = () => write('both.demo', tasks);
  const item = (name, got) => ({ id: crypto.randomUUID(), name, added_by: 'a', created_at: new Date().toISOString(), got_at: got ? new Date().toISOString() : null, got_by: got ? 'b' : null });
  let shopping = read('both.demoshop', null) || [item('Milk'), item('Bin bags'), item('Bananas x6'), item('Bread', true)];
  return {
    session: async () => ({ id: 'a' }), onAuth() {}, watch() {},
    load: async () => ({ people, tasks: structuredClone(tasks), shopping }),
    async shop(op) { shopping = applyShop(shopping, op); write('both.demoshop', shopping); },
    async save(t) {
      if (t.id) tasks = tasks.map(x => x.id === t.id ? { ...x, ...pick(t), repeat_anchor: t.due_date !== x.due_date ? t.due_date : x.repeat_anchor } : x);
      else tasks.push(mk(pick(t)));
      save();
    },
    async setDone(id, done) {
      const t = tasks.find(x => x.id === id);
      if (!t || !!t.done_at === done) return;
      if (done) {
        if (t.repeat !== 'none') {
          const n = mk({ ...pick(t), due_date: nextDate(t.repeat_anchor || t.due_date, t.repeat, t.due_date > T ? t.due_date : T) });
          n.repeat_anchor = t.repeat_anchor; n.auto = true; tasks.push(n); t.next_id = n.id;
        }
        t.done_at = new Date().toISOString(); t.done_by = 'a';
      } else {
        tasks = tasks.filter(x => x.id !== t.next_id || x.done_at);
        t.done_at = t.done_by = t.next_id = null;
      }
      save();
    },
    async remove(id) { tasks = tasks.filter(x => x.id !== id); save(); },
    async nudge(id) { const t = tasks.find(x => x.id === id); t.nudged_by = 'a'; t.nudged_at = new Date().toISOString(); save(); return 'sent'; },
    async stats() {
      const d = new Date(), wk = addDays(T, -((d.getDay() + 6) % 7)), since = { week: wk, month: T.slice(0, 8) + '01', all: '' };
      return people.flatMap(p => Object.entries(since).map(([period, s]) => ({ user_id: p.user_id, period,
        added: tasks.filter(t => t.created_by === p.user_id && !t.auto && t.created_at >= s).length,
        done: tasks.filter(t => t.done_by === p.user_id && t.done_at >= s).length,
        nudges: tasks.filter(t => t.nudged_by === p.user_id && t.nudged_at >= s).length })));
    },
  };
}

function liveStore() {
  const sb = window.supabase.createClient(SUPABASE_URL.trim().replace(/\/+$/, ''), SUPABASE_KEY.trim());
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  const rpc = async (n, a) => ok(await sb.rpc(n, a));
  const clean = t => ({ ...t, due_time: t.due_time ? t.due_time.slice(0, 5) : null });
  // Shopping changes wait in a queue on this phone until Supabase has them, so they survive no signal.
  let queue = read('both.shopq', []), flushing = null;
  const send = op => op.op === 'add' ? sb.from('shopping').upsert(op.rows, { onConflict: 'id', ignoreDuplicates: true })
    : op.op === 'got' ? sb.from('shopping').update({ got_at: op.at, got_by: op.by }).in('id', op.ids)
    : sb.from('shopping').delete().in('id', op.ids);
  const flush = () => flushing ||= (async () => {
    await null; // so "finally" always runs after flushing is set
    try {
      while (queue.length) {
        try { ok(await send(queue[0])); }
        catch (e) {
          if (!/^2[23]/.test(e?.code || '')) throw e; // keep it and try later, unless the item itself was refused
          console.error('Dropped a shopping change', e);
        }
        queue = queue.slice(1); write('both.shopq', queue);
      }
    } finally { flushing = null; }
  })();
  const pending = list => list && queue.reduce(applyShop, list);
  return {
    async session() {
      const { data, error } = await sb.auth.getSession();
      if (data.session) { write('both.me', { id: data.session.user.id, email: data.session.user.email }); return data.session.user; }
      return error && noSignal(error) ? read('both.me', null) : null; // no signal: open with the saved copy
    },
    onAuth: fn => sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_OUT' || ev === 'SIGNED_IN') setTimeout(() => fn(s?.user ?? null)); }),
    signIn: async (email, password) => { const { user } = ok(await sb.auth.signInWithPassword({ email, password })); if (user) write('both.me', { id: user.id, email: user.email }); },
    waiting: () => queue.length,
    async shop(op) { queue = [...queue, op]; write('both.shopq', queue); try { await flush(); } catch (e) { if (!noSignal(e)) throw e; } },
    signOut: () => sb.auth.signOut({ scope: 'local' }),
    async load() {
      const since = new Date(Date.now() - 60 * 864e5).toISOString();
      await flush().catch(e => console.error(e));
      const [people, open, done, shopping] = await Promise.all([
        sb.from('members').select('*').order('slot').then(ok),
        sb.from('tasks').select('*').is('done_at', null).then(ok),
        sb.from('tasks').select('*').gte('done_at', since).order('done_at', { ascending: false }).then(ok),
        sb.from('shopping').select('*').order('created_at').then(r => { if (r.error && /PGRST205|42P01/.test(r.error.code)) return null; return ok(r); }), // null: table not made yet
      ]);
      const r = { people, tasks: [...open, ...done].map(clean), shopping };
      write('both.cache', r);
      return { ...r, shopping: pending(shopping) };
    },
    cached: () => { const c = read('both.cache', null); return c && { ...c, shopping: pending(c.shopping ?? null) }; },
    forget: () => { try { ['both.cache', 'both.me', 'both.shopq'].forEach(k => localStorage.removeItem(k)); queue = []; } catch { /* nothing saved */ } },
    watch: fn => { sb.channel('tasks').on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, fn).subscribe(s => { if (s === 'SUBSCRIBED') fn(); });
      sb.channel('shopping').on('postgres_changes', { event: '*', schema: 'public', table: 'shopping' }, fn).subscribe(); },
    unwatch: () => sb.removeAllChannels(),
    save: async t => { t.id ? ok(await sb.from('tasks').update(pick(t)).eq('id', t.id)) : ok(await sb.from('tasks').insert(pick(t))); },
    setDone: (id, done) => rpc('set_done', { p_id: id, p_done: done }),
    remove: async id => ok(await sb.from('tasks').delete().eq('id', id)),
    nudge: id => rpc('nudge_task', { p_id: id }),
    stats: () => rpc('stats'),
    status: () => rpc('app_status', { p_url: SUPABASE_URL.trim().replace(/\/+$/, '') }),
    setQuiet: (a, b) => rpc('set_quiet', { p_start: a, p_end: b }),
    savePush: s => { const j = s.toJSON(); return rpc('save_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth }); },
    removePush: endpoint => rpc('remove_push', { p_endpoint: endpoint }),
    sendTest: () => rpc('send_test'),
  };
}
export const store = demo ? demoStore() : liveStore();
