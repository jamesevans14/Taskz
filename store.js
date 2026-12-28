// Where tasks live: Supabase when config.js is filled in, otherwise a one-device demo.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { nextDate, today, addDays } from './dates.js';

export const demo = !SUPABASE_URL || !SUPABASE_KEY;
const FIELDS = ['title', 'notes', 'due_date', 'due_time', 'assigned_to', 'repeat', 'remind_before', 'nag_minutes'];
const pick = t => Object.fromEntries(FIELDS.filter(k => k in t).map(k => [k, t[k]]));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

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
  return {
    session: async () => ({ id: 'a' }), onAuth() {}, watch() {},
    load: async () => ({ people, tasks: structuredClone(tasks) }),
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
  return {
    session: async () => (await sb.auth.getSession()).data.session?.user ?? null,
    onAuth: fn => sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_OUT' || ev === 'SIGNED_IN') setTimeout(() => fn(s?.user ?? null)); }),
    signIn: async (email, password) => ok(await sb.auth.signInWithPassword({ email, password })),
    signOut: () => sb.auth.signOut({ scope: 'local' }),
    async load() {
      const since = new Date(Date.now() - 60 * 864e5).toISOString();
      const [people, open, done] = await Promise.all([
        sb.from('members').select('*').order('slot').then(ok),
        sb.from('tasks').select('*').is('done_at', null).then(ok),
        sb.from('tasks').select('*').gte('done_at', since).order('done_at', { ascending: false }).then(ok),
      ]);
      const r = { people, tasks: [...open, ...done].map(clean) };
      write('both.cache', r);
      return r;
    },
    cached: () => read('both.cache', null),
    forget: () => { try { localStorage.removeItem('both.cache'); } catch { /* nothing saved */ } },
    watch: fn => { sb.channel('tasks').on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, fn).subscribe(s => { if (s === 'SUBSCRIBED') fn(); }); },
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
