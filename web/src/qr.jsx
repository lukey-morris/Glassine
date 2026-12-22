import qrcode from 'qrcode-generator';

export const rollLink = (code) => `glassine://roll/${encodeURIComponent(code)}`;

/** QR code as an SVG, with the 4-module quiet zone scanners need. */
export function Qr({ text, style }) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return <svg viewBox={`0 0 ${n + 8} ${n + 8}`} style={style} shapeRendering="crispEdges" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#fff" /><path d={d} fill="#000" /></svg>;
}
