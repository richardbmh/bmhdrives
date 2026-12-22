// The theme: chosen in Settings, kept with the account, and copied to this browser so it's there before the
// first paint (public/theme-init.js reads the copy).
import { THEMES, DEFAULT_THEME } from './themes.js';

const systemDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// 'light' and 'dark' are the choices from before there were themes; anything unknown is the default.
export function themeFor(pref) {
  const id = pref === 'system' ? (systemDark() ? 'petrol' : 'daylight') : pref === 'light' ? 'daylight' : pref === 'dark' ? 'petrol' : pref;
  return THEMES.find((t) => t.id === id) || THEMES.find((t) => t.id === DEFAULT_THEME);
}
export const storedTheme = () => { try { return localStorage.getItem('bmhdrives.theme'); } catch { return null; } };

export function applyTheme(pref) {
  const t = themeFor(pref);
  document.documentElement.dataset.theme = t.id;
  document.documentElement.dataset.mode = t.mode;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.ground);
  dispatchEvent(new Event('bmhdrives-theme'));
  return t.id;
}

// Remember the choice on this device and show it straight away. With animate (a theme the person
// pressed), the whole page cross-fades to the new colours where the browser can do that.
export function chooseTheme(pref, { animate = false } = {}) {
  try { localStorage.setItem('bmhdrives.theme', pref); } catch { /* private mode */ }
  if (animate && themeFor(pref).id !== document.documentElement.dataset.theme && document.startViewTransition && !reducedMotion()) {
    document.startViewTransition(() => applyTheme(pref));
    return themeFor(pref).id;
  }
  return applyTheme(pref);
}
