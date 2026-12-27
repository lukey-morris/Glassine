/** Line icons on a 24 grid: 1.5 stroke, round ends, currentColor. Decorative unless given a label. */
const PATHS = {
  camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></>,
  box: <><path d="M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9"/></>,
  film: <><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4"/></>,
  grid: <><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></>,
  pin: <><path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></>,
  chart: <><path d="M5 20v-6M12 20V8M19 20v-9"/><circle cx="5" cy="11.5" r="1.8"/><circle cx="12" cy="5.5" r="1.8"/><circle cx="19" cy="8.5" r="1.8"/></>,
  search: <><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></>,
  lens: <><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 3.5v4.5M12 16v4.5"/></>,
  gear: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></>,
  plus: <><path d="M12 5v14M5 12h14"/></>,
  sync: <><path d="M19 8a8 8 0 00-14.5 1.5M5 16a8 8 0 0014.5-1.5M19 4v4h-4M5 20v-4h4"/></>,
  import: <><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M4 20h16"/></>,
  more: <><circle cx="6" cy="12" r=".8"/><circle cx="12" cy="12" r=".8"/><circle cx="18" cy="12" r=".8"/></>,
  down: <><path d="M7 10l5 5 5-5"/></>,
  right: <><path d="M10 7l5 5-5 5"/></>,
  flag: <><path d="M6 21V4h11l-2.5 4L17 12H6"/></>,
  loupe: <><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/></>,
  x: <><path d="M6 6l12 12M18 6L6 18"/></>,
  star: <><path d="M12 4l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/></>,
  tag: <><path d="M4 4h8l8 8-8 8-8-8z"/><circle cx="8.5" cy="8.5" r="1"/></>,
  moon: <><path d="M19 14.5A7.5 7.5 0 119.5 5a6 6 0 009.5 9.5z"/></>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/></>,
  folder: <><path d="M4 6h6l2 2.5h8V19H4z"/></>,
  check: <><path d="M5 12.5l4.5 4.5L19 7.5"/></>,
  minus: <><path d="M5 12h14"/></>,
  left: <><path d="M14 7l-5 5 5 5"/></>,
  note: <><path d="M5 4h14v11l-5 5H5zM14 20v-5h5"/></>,
  binder: <><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 4v16M12.5 9H16"/></>,
  undo: <><path d="M9 14L4.5 9.5 9 5M5 9.5h9a5 5 0 010 10h-3"/></>,
  trash: <><path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/></>,
  edit: <><path d="M5 19l1-4L16.5 4.5l3 3L9 18z"/></>,
  alert: <><path d="M12 4l9 16H3zM12 10v4.5M12 17v.2"/></>,
};

export default function Icon({ name, size = 20, fill = 'none', label }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>{PATHS[name]}</svg>
  );
}
