// Light / dark handling shared by the sign-in page, the footer switch, the profile menu and Account.
const systemDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const modeFor = (pref) => (pref === 'dark' || (pref !== 'light' && systemDark()) ? 'dark' : 'light');

export function applyTheme(pref) {
  const mode = modeFor(pref);
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', mode === 'dark' ? '#0e0d0c' : '#f4f3f0');
  dispatchEvent(new Event('bmhdrives-theme'));
  return mode;
}

// Remember the choice on this device and show it straight away. With animate (a switch the person
// pressed), the whole page cross-fades to the new colours where the browser can do that.
export function chooseTheme(pref, { animate = false } = {}) {
  try { localStorage.setItem('bmhdrives.theme', pref); } catch { /* private mode */ }
  const mode = modeFor(pref);
  if (animate && mode !== document.documentElement.dataset.theme && document.startViewTransition && !reducedMotion()) {
    document.startViewTransition(() => applyTheme(pref));
    return mode;
  }
  return applyTheme(pref);
}
