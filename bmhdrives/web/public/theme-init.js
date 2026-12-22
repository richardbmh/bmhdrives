// Set the theme before first paint so there is no flash (a file, not inline, to satisfy the CSP).
// Keep these ids the same as src/themes.js.
(function () {
  var ids = ['petrol', 'plum', 'moss', 'harbor', 'ember', 'graphite', 'forest', 'midnight', 'daylight', 'blossom', 'linen'];
  var light = ['daylight', 'blossom', 'linen'];
  var t = 'petrol';
  try {
    t = localStorage.getItem('bmhdrives.theme') || 'petrol';
    if (t === 'system') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'petrol' : 'daylight';
    if (t === 'light') t = 'daylight';
  } catch (e) { /* private mode */ }
  if (ids.indexOf(t) < 0) t = 'petrol';
  document.documentElement.dataset.theme = t;
  document.documentElement.dataset.mode = light.indexOf(t) < 0 ? 'dark' : 'light';
})();
