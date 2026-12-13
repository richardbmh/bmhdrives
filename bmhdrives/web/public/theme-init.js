// Set the theme before first paint so there is no flash (a file, not inline, to satisfy the CSP).
try {
  var t = localStorage.getItem('bmhdrives.theme') || 'system';
  var d = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
} catch (e) { document.documentElement.dataset.theme = 'dark'; }
