// Colour themes. Runs before the page draws so there's no flash of the wrong colours.
// Each list is: background, panel, text, soft text, lines, person 1, person 2, overdue.
(() => {
  const KEYS = ['bg', 'sheet', 'ink', 'soft', 'line', 'p1', 'p2', 'late'];
  const THEMES = {
    Mint: ['#E8EFED #FBFDFC #14302C #4B6560 #C5D3CF #2B4BD8 #C22A72 #9A3D00', '#10211F #1A302D #E6F0ED #A3BAB5 #35504B #7D93F5 #EA69A3 #FFB27A'],
    Sky: ['#E3EDF7 #FAFCFE #12293F #47607A #BFD0E1 #0B62B8 #B8430F #A01F3C', '#0E1C2B #182A3D #E4EEF8 #9FB5CB #334A62 #4F9BE8 #E07B45 #FF9DAE'],
    Lilac: ['#EEE9F6 #FDFBFF #2A1D45 #61547C #D2C8E2 #6A3BC7 #96560A #A3263F', '#1C1530 #291F43 #EEE8FA #B7AAD2 #473A66 #9F7BEB #CC8629 #FF9DAA'],
    Butter: ['#FAF1C8 #FFFDF3 #332B0B #665B2E #E0D49B #1D5C9E #B03A2E #8F3500', '#211D0E #302A17 #F6EFD3 #C2B78C #514828 #5297E0 #E6766A #FFB27A'],
    Rose: ['#F9E6EA #FFFBFC #401722 #79505B #E6C5CD #B0214F #1F63A8 #913700', '#281218 #3A1C25 #FBE7EC #D0A5B0 #5E3642 #E5608A #4C98DB #FFB27A'],
    Plain: ['#FFFFFF #F5F5F5 #000000 #5A5A5A #D6D6D6 #1D5FD0 #C2410C #A3123A', '#000000 #1C1C1C #FFFFFF #ABABAB #3D3D3D #5590F0 #DE7038 #FF9DAE'],
  };
  const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let theme = get('both.theme', 'Mint'), mode = get('both.mode', 'auto');
  if (!THEMES[theme]) theme = 'Mint';
  const isDark = () => mode === 'dark' || (mode === 'auto' && dark.matches);
  function apply() {
    const s = document.documentElement.style, v = THEMES[theme][isDark() ? 1 : 0].split(' ');
    KEYS.forEach((k, i) => s.setProperty('--' + k, v[i]));
    s.setProperty('--on', isDark() ? v[0] : '#FFFFFF');
    s.colorScheme = isDark() ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]').content = v[0];
  }
  dark.addEventListener('change', apply);
  apply();
  window.themes = {
    names: Object.keys(THEMES), preview: n => THEMES[n][isDark() ? 1 : 0].split(' '),
    get theme() { return theme; }, get mode() { return mode; },
    set(t, m) { theme = t; mode = m; try { localStorage.setItem('both.theme', t); localStorage.setItem('both.mode', m); } catch { /* storage blocked */ } apply(); },
  };
})();
