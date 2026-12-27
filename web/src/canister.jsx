/**
 * A drawing of a roll of film, in the colours of the real one. No logos or copied artwork.
 * The first list and canisters.txt were matched to product photos. Other films from the big brands wear the brand's usual
 * colours, and a film nobody has matched is plain grey.
 */
import { useId } from 'react';
import COLOURS from './canisters.txt?raw';

const Y = '#f2b430', K = '#1c1c1e', W = '#f4f4f1', AG = '#cdd0d6';
const kodak = { bg: Y, ink: K, spine: K }, tmax = { bg: AG, spine: Y, wide: 1 }, ilford = { bg: W, ink: K };

// [brand, name, what's written on it, how it's laid out, colours]
const FILMS = new Map([
  ['Kodak', 'Portra 160', 'Portra', 'pro'], ['Kodak', 'Portra 400', 'Portra', 'pro'], ['Kodak', 'Portra 800', 'Portra', 'pro'], ['Kodak', 'Ektar 100', 'Ektar', 'pro'],
  ['Kodak', 'Gold 200', 'Gold', '', kodak], ['Kodak', 'UltraMax 400', 'UltraMax', '', kodak], ['Kodak', 'ColorPlus 200', 'ColorPlus', 'pin', kodak],
  ['Kodak', 'Ektachrome E100', 'Ektachrome', '', { bg: '#2f6bdc', ink: '#fff', right: Y }],
  ['Kodak', 'Tri-X 400', 'Tri-X', '', { ...tmax, ink: K, right: K }], ['Kodak', 'T-Max 100', 'T-Max', '', { ...tmax, ink: '#46288c' }], ['Kodak', 'T-Max 400', 'T-Max', '', { ...tmax, ink: '#0c7a68' }],
  ['Ilford', 'HP5 Plus', 'HP5', '', { ...ilford, iso: 400, name: '#2f8f2c', spine: '#45b53c' }], ['Ilford', 'FP4 Plus', 'FP4', '', { ...ilford, iso: 125, name: '#1c74bb', spine: '#2f90d8' }],
  ['Ilford', 'Delta 100', 'Delta', 'lines', { ...ilford, name: '#1c74bb', spine: '#2f90d8' }], ['Ilford', 'Delta 400', 'Delta', 'lines', { ...ilford, name: '#22803d', spine: '#34a853' }],
  ['Ilford', 'Delta 3200', 'Delta', 'lines', { ...ilford, name: '#5b2ea6', spine: '#5b2ea6' }], ['Ilford', 'Pan F Plus', 'Pan F', '', { ...ilford, iso: 50, name: '#a86400', spine: '#f3a529' }],
  ['Ilford', 'XP2 Super', 'XP2', '', { ...ilford, iso: 400, name: '#d2331f', spine: '#e8452f' }],
  ['Kentmere', 'Pan 100', 'Kentmere', 'fade', { bg: '#2355a8', bg2: '#1c8175' }], ['Kentmere', 'Pan 400', 'Kentmere', 'fade', { bg: '#30298f', bg2: '#84409c' }],
  ['Fujifilm', '400', 'Fujifilm', '', { ...ilford, name: '#2b7d22', spine: '#46a536', right: '#46a536' }], ['Fujifilm', 'Velvia 50', 'Velvia', 'velvia'], ['Fujifilm', 'Provia 100F', 'Provia', 'provia'],
  ['CineStill', '800T', '800T', 'holes', { bg: '#cb2229' }], ['CineStill', '400D', '400D', 'holes', { bg: '#5b2fc4' }], ['CineStill', '50D', '50D', 'holes', { bg: '#1f6ddb' }],
  ['Foma', 'Fomapan 100', 'Fomapan', 'foma', { num: '#f7d922' }], ['Foma', 'Fomapan 200', 'Fomapan', 'foma', { num: '#ff8a42' }], ['Foma', 'Fomapan 400', 'Fomapan', 'foma', { num: '#8fe04a' }],
  ['Lomography', 'Color Negative 400', 'Lomo', '', { bg: K }], ['Lomography', 'Color Negative 800', 'Lomo', '', { bg: K }], ['Harman', 'Phoenix 200', 'Phoenix', '', { bg: '#de442f' }],
].map(([brand, name, short, kind, c = {}]) => [`${brand} ${name}`.toLowerCase(), { short, kind, c }]));

// One film a line, the same list in every app: "Maker Name|bg=…|two=…". `two` colours the label below the name, `fade` is what bg fades into.
const MORE = new Map(COLOURS.trim().split('\n').map((line) => {
  const [film, ...parts] = line.trim().split('|');
  return [film.toLowerCase(), Object.fromEntries(parts.map((p) => p.split('=')).map(([k, v]) => [k, `#${v}`]))];
}));

// Other films from these brands: the brand's usual colours. Where a brand has clearly different ranges, a word in the name picks one.
const BRANDS = [
  ['Kodak', kodak, [[/portra|ektar|ektacolor/i, 'pro'], [/vision3|double-x/i, { bg: K, right: Y }], [/tri-x|t-max|plus-x|panatomic|technical|infrared|verichrome|bw400/i, { ...tmax, ink: K }], [/chrome/i, { bg: '#2f6bdc', right: Y }]]],
  ['Fujifilm', { ...ilford, name: '#2b7d22', spine: '#46a536' }, [[/neopan/i, { bg: '#1f7a3a' }], [/velvia/i, 'velvia'], [/provia|astia|sensia|t64/i, 'provia']]],
  ['Ilford', { ...ilford, spine: '#8b8d93' }], ['Kentmere', { bg: '#30298f' }], ['Harman', { bg: '#de442f' }, [[/azure/i, { bg: '#1f7fc4' }]]], ['Foma', { bg: '#26378f', right: W }], ['CineStill', { bg: K }, [[/redrum/i, { bg: '#b0121b' }]]],
  ['Lomography', { bg: K }, [[/purple/i, { bg: '#6d3aa3' }], [/turquoise/i, { bg: '#12908f' }], [/redscale/i, { bg: '#b83222' }], [/grey|kino|orca/i, { bg: '#4a4d53' }]]],
  ['AgfaPhoto', { bg: '#c8202b' }], ['Agfa', { bg: '#d8451f' }],
];
const PLAIN = { bg: AG, ink: K };

/** Takes a film, a roll of it, or its whole name. */
function look(film) {
  const f = typeof film === 'string' ? { name: film } : film;
  const full = [f.stock_manufacturer ?? f.manufacturer, f.stock_name ?? f.name].filter(Boolean).join(' ').trim();
  const known = FILMS.get(full.toLowerCase());
  const brand = BRANDS.find(([b]) => full.toLowerCase().startsWith(`${b.toLowerCase()} `));
  const name = brand ? full.slice(brand[0].length + 1) : f.stock_name ?? f.name ?? '';
  const iso = String(f.box_iso ?? known?.c.iso ?? full.match(/\d{2,4}/g)?.at(-1) ?? '');
  if (known) return { full, iso, ...known };
  const style = MORE.get(full.toLowerCase()) ?? brand?.[2]?.find(([re]) => re.test(name))?.[1] ?? brand?.[1] ?? PLAIN;
  // Only as many words as fit, without the speed that's written underneath.
  const words = name.split(/\s+/).filter((w) => w !== iso);
  let short = words[0] || brand?.[0] || f.stock_manufacturer || f.manufacturer || name;
  for (const w of words.slice(1)) if (`${short} ${w}`.length <= 10) short += ` ${w}`; else break;
  return { full, iso, short: short.slice(0, 12), ...(typeof style === 'string' ? { kind: style, c: {} } : { kind: '', c: style }) };
}

// The label sits at x 9 to 83, y 25 to 115.
export default function Canister({ film, format = '35mm', size = 44 }) {
  const id = useId();
  const { full, iso, short, kind, c } = look(film);
  const box = (x, y, w, h, fill, key) => <rect key={key ?? `${x},${y},${w},${h}`} x={x} y={y} width={w} height={h} fill={fill} />;
  const bg = c.bg || K;
  let ink = c.ink || '#fff', name = c.name || ink, num = c.num || ink, left = 9, right = 83, nameAt = 58, isoAt = 91;
  const art = [];
  if (kind === 'pro') { art.push(box(9, 25, 74, 90, K), box(9, 25, 21, 90, Y)); left = 30; }
  else if (kind === 'fade') art.push(box(9, 25, 74, 90, `url(#${id}f)`));
  else if (kind === 'velvia') { art.push(box(9, 25, 74, 62, '#43ab38'), box(9, 87, 74, 28, W), box(9, 25, 13, 31, W), box(9, 56, 13, 31, '#2b5fc4')); left = 22; ink = num = '#0f2a0c'; name = K; nameAt = 106; isoAt = 68; }
  else if (kind === 'provia') { art.push(box(9, 25, 74, 90, '#3f9f38'), box(9, 43, 74, 52, '#2622a6'), box(9, 25, 13, 90, W)); left = 22; nameAt = 60; isoAt = 87; }
  else if (kind === 'foma') { art.push(box(9, 25, 74, 90, '#26378f'), box(70, 25, 8, 90, W)); right = 70; }
  else {
    art.push(box(9, 25, 74, 90, c.fade ? `url(#${id}f)` : bg, 'bg'));
    if (c.two) { art.push(box(9, 62, 74, 53, c.two)); nameAt = 53; }
    if (c.spine) { const w = c.wide ? 21 : 13; art.push(box(9, 25, w, 90, c.spine)); left = 9 + w; }
    if (c.right) { const w = c.wide ? 7 : 11; art.push(box(83 - w, 25, w, 90, c.right)); right = 83 - w; }
  }
  const mid = (left + right) / 2, wide = right - left - 5;
  if (kind === 'holes') for (const y of [30, 104]) for (let i = 0; i < 6; i++) art.push(<rect key={`${y}${i}`} x={12 + i * 11.4} y={y} width="6" height="6" rx="1" fill={K} />);
  if (kind === 'pin') for (const y of [96, 98.6, 101.2]) art.push(box(left, y, right - left, 1.1, K));
  if (kind === 'lines') for (let i = 0; i < 4; i++) art.push(box(mid - 8 - i * 5.5, 97 + i * 4, 16 + i * 11, 1.7, c.spine));
  const text = (t, y, most, fill, weight) => {
    const s = Math.min(most, wide / (t.length * 0.6));
    return <text x={mid} y={y} fontSize={s} fontWeight={weight} textAnchor="middle" fill={fill} {...(kind === 'pin' && weight === 600 ? { stroke: bg, strokeWidth: 5, strokeLinejoin: 'round', paintOrder: 'stroke' } : {})}>{t}</text>;
  };
  // 35mm in its can, 120 on its spool, sheet film in its box.
  const cap = 'var(--cap)'; // lighter in the dark theme, where black would disappear
  const shell = format === '120' ? [box(8, 13, 76, 9, cap), box(8, 118, 76, 9, cap), box(40, 7, 12, 6, cap), box(40, 127, 12, 6, cap)]
    : format === 'sheet' ? [box(5, 21, 82, 98, cap)]
      : [<rect key="a" x="33" y="3" width="26" height="16" rx="3" />, <rect key="b" x="38" y="126" width="16" height="8" rx="2" />, <rect key="c" x="6" y="15" width="80" height="11" rx="4" />, <rect key="d" x="6" y="114" width="80" height="12" rx="4" />];
  const label = format === '120' ? 'translate(5.5 -1.4) scale(.88 1.02)' : undefined;
  return (
    <svg className="can" height={size} width={(size * 92) / 138} viewBox="0 0 92 138" aria-hidden="true" data-film={full}>
      <defs>
        <linearGradient id={id} x2="1">
          <stop stopColor="#000" stopOpacity=".3" /><stop offset=".14" stopColor="#000" stopOpacity=".04" /><stop offset=".27" stopColor="#fff" stopOpacity=".3" />
          <stop offset=".44" stopColor="#fff" stopOpacity="0" /><stop offset=".78" stopColor="#000" stopOpacity=".03" /><stop offset="1" stopColor="#000" stopOpacity=".36" />
        </linearGradient>
        {(kind === 'fade' || c.fade) && <linearGradient id={`${id}f`} x2="0" y2="1"><stop stopColor={bg} /><stop offset="1" stopColor={c.fade ?? c.bg2} /></linearGradient>}
      </defs>
      <g fill={cap}>{shell}</g>
      <g transform={label}>
        {art}
        {kind === 'holes' ? text(short, 80, 30, num, 600) : <>{short && text(short, nameAt, 17, name, 500)}{iso && text(iso, isoAt, 36, num, 600)}</>}
      </g>
      {format !== 'sheet' && <rect x={format === '120' ? 13.4 : 9} y="25" width={format === '120' ? 65.2 : 74} height="90" fill="none" stroke="var(--can-edge)" />}
      <g fill={`url(#${id})`}>
        {format === '120' ? <><rect x="8" y="13" width="76" height="9" /><rect x="13.4" y="22" width="65.2" height="96" /><rect x="8" y="118" width="76" height="9" /></>
          : format !== 'sheet' && <><rect x="6" y="15" width="80" height="11" rx="4" /><rect x="9" y="26" width="74" height="88" /><rect x="6" y="114" width="80" height="12" rx="4" /></>}
      </g>
    </svg>
  );
}

/** A roll's film, with its canister beside the name. */
export const FilmName = ({ film, format, size, children }) => <span className="film-name"><Canister film={film} format={format} size={size} /><span>{children}</span></span>;
