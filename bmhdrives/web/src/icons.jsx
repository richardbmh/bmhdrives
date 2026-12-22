// One outline icon set, 24px grid, 1.6px stroke (same drawing rules as BmhTalk and BmhFleet).
const P = {
  bolt: <path d="M13 3 5 13.5h6l-1 7.5 8-10.5h-6Z" />,
  gauge: <><path d="M4 16a8 8 0 1 1 16 0" /><path d="m12 16 4-5" /><path d="M4 16h2M18 16h2M12 8v1.5" /></>,
  archive: <><rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2" /><path d="M5 9v9.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4" /></>,
  alert: <><path d="M12 4 2.8 19.5h18.4Z" /><path d="M12 10v4.5M12 17h.01" /></>,
  receipt: <><path d="M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3Z" /><path d="M9 8h6M9 11.5h6M9 15h3.5" /></>,
  dollar: <><path d="M12 3.5v17" /><path d="M16.5 7.5c0-1.7-2-2.8-4.5-2.8S7.5 5.8 7.5 7.6c0 4.4 9 2.4 9 6.9 0 1.9-2 3-4.5 3s-4.5-1.1-4.5-2.9" /></>,
  file: <><path d="M6 3.5h8l4 4v13H6Z" /><path d="M14 3.5v4h4" /></>,
  camera: <><path d="M4 8h3l1.5-2.5h7L17 8h3v11H4Z" /><circle cx="12" cy="13.5" r="3.5" /></>,
  upload: <><path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5" /><path d="M4.5 15v4.5h15V15" /></>,
  download: <><path d="M12 4v11.5M7.5 11 12 15.5l4.5-4.5" /><path d="M4.5 15v4.5h15V15" /></>,
  thermo: <><path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a3.5 3.5 0 1 1-4 0Z" /><path d="M12 9v7" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3 19.5a6 6 0 0 1 12 0" /><circle cx="17" cy="9" r="2.5" /><path d="M16.5 14a4.5 4.5 0 0 1 4.5 4.5" /></>,
  activity: <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />,
  shield: <path d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6Z" />,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" /></>,
  home: <><path d="M4 11 12 4.5 20 11" /><path d="M6 9.5V20h12V9.5" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  cog: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>,
  mail: <><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><path d="m4 7 8 6 8-6" /></>,
  user: <><circle cx="12" cy="8.5" r="3.7" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
  signOut: <><path d="M14 4H6v16h8" /><path d="M10.5 12H20M16.5 8.5 20 12l-3.5 3.5" /></>,
  sun: <><circle cx="12" cy="12" r="3.8" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" /></>,
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z" />,
  monitor: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  back: <path d="m15 6-6 6 6 6" />,
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />,
  edit: <><path d="M4 20h4L19 9l-4-4L4 16Z" /><path d="m13.5 6.5 4 4" /></>,
  external: <><path d="M14 4h6v6M20 4l-8.5 8.5" /><path d="M18 14v5H5V6h5" /></>,
  refresh: <><path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5" /><path d="M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.4-4.4" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  ha: <><path d="M12 3.5 3.5 11v9.5h17V11Z" /><circle cx="12" cy="13" r="1.6" /><circle cx="9" cy="16.5" r="1.2" /><circle cx="15" cy="16.5" r="1.2" /><path d="M12 14.6v5.9M9.8 17.3 12 19M14.2 17.3 12 19" /></>,
  drive: <><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="M3.5 12h17" /><path d="M7 8.5h5M7 15.5h5" /><circle cx="16.5" cy="8.5" r=".9" /><circle cx="16.5" cy="15.5" r=".9" /></>,
  nvme: <><rect x="2.5" y="8" width="19" height="8" rx="1.5" /><path d="M5.5 11h3M5.5 13h3M11 10.5h3v3h-3zM17 11v2" /></>,
  ssd: <><rect x="4" y="3.5" width="16" height="17" rx="2.5" /><rect x="7.5" y="7" width="9" height="6" rx="1.2" /><path d="M8 17h2M12 17h4" /></>,
  hdd: <><rect x="4" y="3.5" width="16" height="17" rx="2.5" /><circle cx="12" cy="10.5" r="4" /><circle cx="12" cy="10.5" r=".8" /><path d="m15.5 17.5-3-6" /></>,
  server: <><rect x="3.5" y="4" width="17" height="7" rx="2" /><rect x="3.5" y="13" width="17" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" /></>,
  laptop: <><rect x="5" y="5" width="14" height="10.5" rx="1.8" /><path d="M2.5 19h19" /></>,
  cloud: <path d="M7 18.5a4.2 4.2 0 0 1-.5-8.4 5.5 5.5 0 0 1 10.6-.7 4.6 4.6 0 0 1-.4 9.1Z" />,
  nas: <><rect x="4.5" y="3" width="15" height="18" rx="2" /><path d="M8.5 6.5v7M12 6.5v7M15.5 6.5v7M8.5 17.5h7" /></>,
  box: <><path d="m12 3 7.8 4.5v9L12 21l-7.8-4.5v-9Z" /><path d="M4.2 7.5 12 12l7.8-4.5M12 12v9" /></>,
  play: <path d="M7.5 5.5v13l11-6.5z" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" />,
  bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  pulse: <path d="M3 12h3.5l2-5 3.5 10 2.5-7 1.5 2H21" />,
  heart: <path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10Z" />,
  windows: <><path d="M3.5 5.5 10.5 4.5v7h-7zM12.5 4.2 20.5 3v8.5h-8zM3.5 12.5h7v7l-7-1zM12.5 12.5h8V21l-8-1.2z" /></>,
  apple: <><path d="M15.5 3.5c-1.2.1-2.5.9-3 2.1-.4 1-.3 1.9-.2 2 1.2.1 2.4-.7 2.9-1.8.4-1 .4-1.9.3-2.3Z" /><path d="M12 8.6c-.8 0-1.9-.7-3-.7-2.2 0-4 1.9-4 5 0 3.4 2.4 7.6 4.3 7.6.9 0 1.5-.6 2.7-.6s1.7.6 2.7.6c1.4 0 2.8-2.3 3.4-4.1-1.6-.7-2.5-2.1-2.5-3.7 0-1.4.7-2.6 1.9-3.3-.8-1.1-2-1.6-3.1-1.6-1 0-1.8.7-2.4.8Z" /></>,
  bays: <><rect x="3.5" y="4" width="17" height="16" rx="2.5" /><path d="M8.5 4v16M15.5 4v16" /><path d="M6 7h.01M12 7h.01M18 7h.01" /></>,
  linux: <><path d="M12 3.5c-2 0-3 1.7-3 4 0 1.5-.5 2.5-1.5 4S5.5 15 6 17.5c.3 1.6 2 2.5 3 2.5h6c1 0 2.7-.9 3-2.5.5-2.5-.5-4.5-1.5-6S15 9 15 7.5c0-2.3-1-4-3-4Z" /><path d="M10.5 8h.01M13.5 8h.01M10.5 10.5c1 .7 2 .7 3 0" /></>,
  docker: <><path d="M3 12.5h16c.5-1.5 2-2 2.5-1.5-.3 1.6-1.5 2.4-2.8 2.4-1.2 3.6-4.3 6.1-9.2 6.1-3.9 0-6.2-2.4-6.5-7Z" /><path d="M6 12.5v-3h3v3M9 12.5v-3h3v3M12 12.5v-3h3v3M9 9.5v-3h3v3" /></>,
  wrench: <path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.5-7.5a4 4 0 0 0-2-2Zm0 0L17 4l3 3-2.5 2.5" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M4 4l16 16M10 6c.6-.3 1.3-.5 2-.5 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.6M6.6 6.6C3.9 8.4 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1" /></>,
  copy: <><rect x="8.5" y="8.5" width="12" height="12" rx="2" /><path d="M15.5 8.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h3.5" /></>,
  tag: <><path d="M3.5 12.5V4.5h8l9 9-8 8z" /><circle cx="8" cy="8.5" r="1.4" /></>,
  layers: <><path d="m12 3.5 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>,
};

export function Icon({ name, size = 18, class: cls = '', label }) {
  return (
    <svg class={`icon ${cls}`} viewBox="0 0 24 24" width={size} height={size} style={size !== 18 ? { width: size, height: size } : undefined}
      aria-hidden={label ? undefined : 'true'} role={label ? 'img' : undefined} aria-label={label}>
      {P[name] || P.drive}
    </svg>
  );
}

// The BmhDrives mark, drawn like BmhTalk's and BmhFleet's: a white outline (a two-bay drive
// enclosure) with the two bars, the lower one and its light in the accent mint.
export function Mark({ size = 26 }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <rect x="11" y="13" width="42" height="38" rx="7.5" fill="none" stroke="currentColor" stroke-width="3.4" />
      <path d="M11 32 H53" stroke="currentColor" stroke-width="3.4" />
      <rect x="18" y="20.2" width="21" height="4.6" rx="2.3" fill="currentColor" opacity=".32" />
      <circle cx="45.5" cy="22.5" r="2.6" fill="currentColor" opacity=".32" />
      <rect x="18" y="39.2" width="21" height="4.6" rx="2.3" fill="var(--accent, #8fe3b8)" />
      <circle cx="45.5" cy="41.5" r="2.6" fill="var(--accent, #8fe3b8)" />
    </svg>
  );
}

export const driveIcon = (type) => (type === 'nvme' ? 'nvme' : type === 'ssd' ? 'ssd' : 'hdd');
export const hostIcon = (p) => (p === 'windows' ? 'windows' : p === 'macos' ? 'apple' : p === 'homeassistant' ? 'ha' : p === 'linux' || p === 'proxmox' ? 'linux' : 'server');

// What kind of machine a host is, for the lists: its system's own logo is on its page.
export const deviceIcon = (h) => (h.kind === 'container' ? 'box' : h.kind === 'vm' ? (/vps|cloud|amazon|google/i.test(`${h.name} ${h.virt?.type || h.virt || ''}`) ? 'cloud' : 'layers')
  : ['truenas', 'unraid'].includes(h.platform) ? 'nas' : h.platform === 'windows' ? 'monitor' : h.platform === 'macos' ? 'laptop' : h.platform === 'homeassistant' ? 'ha' : 'server');
