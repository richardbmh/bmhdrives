// Light / dark handling shared by the sign-in page, the footer switch, the profile menu and Account.
const systemDark = () => matchMedia('(prefers-color-scheme: dark)').matches;

export function applyTheme(pref) {
  const mode = pref === 'dark' || (pref !== 'light' && systemDark()) ? 'dark' : 'light';
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', mode === 'dark' ? '#0e0d0c' : '#f4f3f0');
  dispatchEvent(new Event('bmhdrives-theme'));
  return mode;
}

// Remember the choice on this device and show it straight away.
export function chooseTheme(pref) {
  try { localStorage.setItem('bmhdrives.theme', pref); } catch { /* private mode */ }
  return applyTheme(pref);
}
