// The themes, in the order the picker shows them. Their colours are in themes.css.
export const THEMES = [
  { id: 'petrol', name: 'Petrol', note: 'Deep blue-green with cyan', mode: 'dark', ground: '#0d1b1e' },
  { id: 'plum', name: 'Plum', note: 'Dark wine with soft pink', mode: 'dark', ground: '#1b141c' },
  { id: 'moss', name: 'Moss', note: 'Dark olive with pale blue', mode: 'dark', ground: '#171a12' },
  { id: 'harbor', name: 'Harbor', note: 'Night blue with clear sky', mode: 'dark', ground: '#0f1828' },
  { id: 'ember', name: 'Ember', note: 'Warm brown with sand', mode: 'dark', ground: '#1c1512' },
  { id: 'graphite', name: 'Graphite', note: 'Plain gray with silver', mode: 'dark', ground: '#131415' },
  { id: 'forest', name: 'Forest', note: 'Deep pine with mint', mode: 'dark', ground: '#0f1a14' },
  { id: 'midnight', name: 'Midnight', note: 'Near black with soft blue', mode: 'dark', ground: '#0a0b10' },
  { id: 'daylight', name: 'Daylight', note: 'Bright and cool with teal', mode: 'light', ground: '#f6f9f9' },
  { id: 'blossom', name: 'Blossom', note: 'Pale pink with raspberry', mode: 'light', ground: '#fbf6f9' },
  { id: 'linen', name: 'Linen', note: 'Warm paper with ink blue', mode: 'light', ground: '#f8f5ef' },
];
export const DEFAULT_THEME = 'petrol';

// The condition report's colours: Daylight's, on white paper whatever theme the app is in, since the report is
// printed and posted with a listing. The grade colours are Daylight's own, dark enough to read on their tints.
export const REPORT_COLORS = {
  paper: '#ffffff', panel: '#f3f7f7', line: '#dbe5e5', text: '#10282b', muted: '#41595b', faint: '#5d7375', accent: '#0b6b78',
  positive: '#0b5a3b', positiveBg: '#e2f1e9', warning: '#684700', warningBg: '#f7eed6', negative: '#9e1a32', negativeBg: '#f9e3e7',
};
