// Editing a scan: what an edit holds, and the sums that turn a scan into the edited picture. The Edit screen imports this
// file too and does the same sums on the graphics card (web/src/darkroom.js), so change both together.
//
// Places and sizes are in long edges: 1 is the picture's longest side, measured from its middle, after quarter turns.
// That way one edit fits every size of the same scan.

export const FLAT = [0, .25, .5, .75, 1];
export const NONE = { ex: 0, co: 0, hi: 0, sh: 0, te: 0, ti: 0, sa: 0, bw: 0, to: 0, sp: 0, gr: 0, gs: 30, cu: FLAT, q: 0, fl: 0, an: 0, ratio: 'Original', c: null, shape: null };
/** The ones that stay with their frame: turns, flip, angle and crop. shape is the scan's height for a width of 1, for lining up marks. */
export const CROP_KEYS = ['q', 'fl', 'an', 'ratio', 'c', 'shape'];
export const RATIOS = { Original: 0, Free: 0, '3:2': 1.5, '4:5': 1.25, Square: 1 };
const LIMITS = { ex: [-2, 2], co: 100, hi: 100, sh: 100, te: 100, ti: 100, sa: 100, to: 100, sp: [0, 100], gr: [0, 100], gs: [0, 100], an: [-15, 15] };

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What came from outside as a whole, safe edit. null if it isn't one, or changes nothing. */
export function cleanEdit(from) {
  if (!from || typeof from !== 'object') return null;
  const e = { ...NONE };
  const num = (v, or) => (typeof v === 'number' && Number.isFinite(v) ? v : or);
  for (const [k, l] of Object.entries(LIMITS)) { const [a, b] = Array.isArray(l) ? l : [-l, l]; e[k] = clamp(num(from[k], NONE[k]), a, b); }
  e.bw = from.bw ? 1 : 0; e.fl = from.fl ? 1 : 0; e.q = ((Math.round(num(from.q, 0)) % 4) + 4) % 4;
  if (Array.isArray(from.cu) && from.cu.length === 5) { let low = 0; e.cu = from.cu.map((v) => (low = clamp(num(v, 0), low, 1))); }
  if (Object.hasOwn(RATIOS, from.ratio)) e.ratio = from.ratio;
  const c = from.c;
  if (c && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(c[k])) && c.w > .01 && c.h > .01) e.c = { x: clamp(c.x, -1, 1), y: clamp(c.y, -1, 1), w: Math.min(c.w, 2), h: Math.min(c.h, 2) };
  e.shape = num(from.shape, 0) > 0 ? from.shape : null;
  return plain(e) ? null : e;
}
/** Does it leave the scan as it is? */
export const plain = (e) => Object.keys(NONE).every((k) => k === 'shape' || (k === 'gs' && !e.gr) || same(e[k], NONE[k]));
/** The part of an edit a look keeps. */
export const lookOf = (e) => Object.fromEntries(Object.keys(NONE).filter((k) => !CROP_KEYS.includes(k)).map((k) => [k, e[k]]));

/* ---------- Where things are ---------- */

/** Width and height after quarter turns, for a scan `shape` high for a width of 1. */
export const sizeOf = (e, shape) => { const s = shape <= 1 ? [1, shape] : [1 / shape, 1]; return e.q % 2 ? [s[1], s[0]] : s; };

export function inside(r, an, [W, H]) {
  const a = an * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), e = 1e-6;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([u, v]) => {
    const x = r.x + u * r.w / 2, y = r.y + v * r.h / 2;
    return Math.abs(x * c + y * s) <= W / 2 + e && Math.abs(-x * s + y * c) <= H / 2 + e;
  });
}
/** The biggest step from 0 to 1 that ok() allows. */
export function most(ok) {
  if (ok(1)) return 1;
  let a = 0, b = 1;
  for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (ok(m)) a = m; else b = m; }
  return a;
}
/** The crop as it is used: the one asked for, made small enough that no empty corner shows. */
export function cropOf(e, shape) {
  const S = sizeOf(e, shape), r = e.c || { x: 0, y: 0, w: S[0], h: S[1] };
  const shrink = (x, y) => { const t = most((k) => inside({ x, y, w: r.w * k, h: r.h * k }, e.an, S)); return { x, y, w: r.w * t, h: r.h * t, t }; };
  let out = shrink(r.x, r.y);
  if (out.t < .05) out = shrink(0, 0);
  return { x: out.x, y: out.y, w: out.w, h: out.h };
}

/** Marks drawn on the whole scan, moved to where that spot is in the edited picture. Both are in widths of their picture. */
export function moveMarks(marks, e) {
  if (!e?.shape || !marks.length) return marks;
  const r = cropOf(e, e.shape), W = e.shape <= 1 ? 1 : 1 / e.shape;
  const a = e.an * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  return marks.map((m) => {
    let p = m.p;
    // A box is kept as two corners, which only works while it's level.
    const box = m.t === 'crop' && e.an;
    if (box) { const [[x0, y0, s], [x1, y1]] = p; p = [[x0, y0, s], [x1, y0, s], [x1, y1, s], [x0, y1, s], [x0, y0, s]]; }
    return { ...m, t: box ? 'pen' : m.t, w: m.w * W / r.w, p: p.map(([x, y, ...rest]) => {
      let u = (x - .5) * W, v = (y - e.shape / 2) * W;
      for (let i = 0; i < e.q; i++) [u, v] = [-v, u];
      if (e.fl) u = -u;
      return [(u * cos - v * sin - r.x + r.w / 2) / r.w, (u * sin + v * cos - r.y + r.h / 2) / r.w, ...rest];
    }) };
  });
}

/* ---------- Light and colour ---------- */

const LUMA = [.2126, .7152, .0722];

/** The tone curve through its five points, never overshooting them. */
export function bend(p) {
  const m = [0, 1, 2, 3].map((i) => (p[i + 1] - p[i]) * 4);
  const t = [m[0], ...[1, 2, 3].map((i) => (m[i - 1] * m[i] <= 0 ? 0 : 2 * m[i - 1] * m[i] / (m[i - 1] + m[i]))), m[3]];
  return (x) => {
    const i = Math.min(3, Math.floor(x * 4)), u = x * 4 - i, a = u * u, b = a * u;
    return clamp((2 * b - 3 * a + 1) * p[i] + (b - 2 * a + u) * t[i] / 4 + (3 * a - 2 * b) * p[i + 1] + (b - a) * t[i + 1] / 4, 0, 1);
  };
}
/** Contrast, then the tone curve: what each of red, green and blue becomes, 0 to 1. */
export function toneOf(e) {
  const f = bend(e.cu), co = e.co / 100;
  return (x) => f(clamp(co > 0 ? x + (x * x * (3 - 2 * x) - x) * co * .9 : x + (.46 + (x - .46) * .45 - x) * -co * .8, 0, 1));
}
/** Exposure, temperature and tint: how many times brighter red, green and blue get. */
export function gainOf(e) {
  const te = e.te / 100, ti = e.ti / 100, w = [1 + te * .35, 1, 1 - te * .4], n = w[0] * LUMA[0] + LUMA[1] + w[2] * LUMA[2];
  return [w[0] * (1 + ti * .1), 1 - ti * .22, w[2] * (1 + ti * .1)].map((v) => (v / n * 2 ** e.ex) ** (1 / 2.2));
}
/** Highlights and shadows: how many times brighter something of brightness l gets. */
export function liftOf(e) {
  const hi = e.hi / 100, sh = e.sh / 100;
  return (l) => {
    const s = clamp(l, 0, 1), up = sh * .84 * s * (1 - s) ** 2.2, down = hi > 0 ? hi * .5 * s * s * (1.15 - s) : hi * .28 * s ** 3;
    return l < 1e-4 ? 1 + sh * .84 : Math.max(0, l + up + down) / l;
  };
}

/* ---------- Detail ---------- */

export const FINE = 1 / 2400; // the size of the smallest detail that sharpening and grain work on
export const NOISE = 512;
let noise = null;
/** A square of film grain that repeats, the same every time. 128 is no grain. */
export function grainTile() {
  if (noise) return noise;
  noise = new Uint8Array(NOISE * NOISE);
  let s = 20260128;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  for (let i = 0; i < noise.length; i++) noise[i] = Math.round(clamp(128 + (next() + next() + next() - 1.5) * 128, 0, 255));
  return noise;
}
export const grainCell = (e) => FINE * (1 + e.gs / 100 * 2.5);
/** Seen from further away than its size, detail evens out. sc is pixels to a long edge. */
export const seen = (size, sc) => Math.min(1, size * sc);

/* ---------- The whole picture ---------- */

/**
 * Makes the edited picture from a scan's pixels: { data, width, height }, three to a pixel, 8 or 16 bit.
 * Lets other work in every few milliseconds, as a big scan takes seconds.
 */
export async function develop({ data, width: w, height: h }, e) {
  const deep = data instanceof Uint16Array, top = deep ? 65535 : 255, L = Math.max(w, h);
  const [W, H] = e.q % 2 ? [h, w] : [w, h];
  const r = cropOf(e, h / w), width = Math.max(1, Math.min(W, Math.round(r.w * L))), height = Math.max(1, Math.min(H, Math.round(r.h * L)));
  const out = new (deep ? Uint16Array : Uint8Array)(width * height * 3);
  let rest = performance.now();
  const breathe = async () => { if (performance.now() - rest > 12) { await new Promise((ok) => setImmediate(ok)); rest = performance.now(); } };

  // 1. Turn and crop. Level pictures are copied pixel for pixel; at an angle each pixel is worked out from the 16 around it.
  const a = e.an * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  const back = (u, v) => { if (e.fl) u = -u; return e.q === 1 ? [v, -u] : e.q === 2 ? [-u, -v] : e.q === 3 ? [-v, u] : [u, v]; };
  // A level crop starts on a whole pixel, so it stays exactly as sharp.
  const x0 = e.an ? r.x * L - width / 2 : clamp(Math.round(r.x * L + W / 2 - width / 2), 0, W - width) - W / 2;
  const y0 = e.an ? r.y * L - height / 2 : clamp(Math.round(r.y * L + H / 2 - height / 2), 0, H - height) - H / 2;
  const at = (i, j) => { const x = x0 + i + .5, y = y0 + j + .5; return back(x * cos + y * sin, -x * sin + y * cos); }; // in pixels from the scan's middle
  const [ox, oy] = at(0, 0), [ax, ay] = at(1, 0), [bx, by] = at(0, 1);
  const dx = ax - ox, dy = ay - oy, ex = bx - ox, ey = by - oy;
  const cubic = (t, k) => { k[0] = ((2 - t) * t - 1) * t / 2; k[1] = (3 * t - 5) * t * t / 2 + 1; k[2] = ((4 - 3 * t) * t + 1) * t / 2; k[3] = (t - 1) * t * t / 2; };
  const kx = new Float64Array(4), ky = new Float64Array(4), cols = new Int32Array(4);
  for (let j = 0, o = 0; j < height; j++) {
    let px = ox + ex * j + w / 2 - .5, py = oy + ey * j + h / 2 - .5;
    if (!e.an) {
      for (let i = 0; i < width; i++, o += 3, px += dx, py += dy) { const s = (Math.round(py) * w + Math.round(px)) * 3; out[o] = data[s]; out[o + 1] = data[s + 1]; out[o + 2] = data[s + 2]; }
    } else {
      for (let i = 0; i < width; i++, o += 3, px += dx, py += dy) {
        const fx = Math.floor(px), fy = Math.floor(py);
        cubic(px - fx, kx); cubic(py - fy, ky);
        for (let n = 0; n < 4; n++) cols[n] = clamp(fx - 1 + n, 0, w - 1) * 3;
        let R = 0, G = 0, B = 0;
        for (let n = 0; n < 4; n++) {
          const row = clamp(fy - 1 + n, 0, h - 1) * w * 3;
          for (let m = 0; m < 4; m++) { const k = ky[n] * kx[m], s = row + cols[m]; R += data[s] * k; G += data[s + 1] * k; B += data[s + 2] * k; }
        }
        out[o] = clamp(R + .5, 0, top); out[o + 1] = clamp(G + .5, 0, top); out[o + 2] = clamp(B + .5, 0, top);
      }
    }
    await breathe();
  }

  // 2. Light, colour and detail, in place, one row at a time.
  const gain = gainOf(e), lift = liftOf(e), tone = toneOf(e), STEPS = 4096;
  const tones = Float32Array.from({ length: STEPS + 2 }, (_, i) => tone(Math.min(1, i / STEPS)));
  const lifts = Float32Array.from({ length: STEPS * 4 + 2 }, (_, i) => lift(i / STEPS));
  const curve = (v) => { const x = v <= 0 ? 0 : v >= 1 ? STEPS : v * STEPS, i = x | 0; return tones[i] + (tones[i + 1] - tones[i]) * (x - i); };
  const sat = 1 + e.sa / 100, warm = e.to / 100;
  const reach = Math.max(1, Math.round(FINE * L)), sharp = e.sp / 100 * 2.2 * seen(FINE, L);
  // Sharpening looks at the brightness above and below, before those rows were changed.
  const rows = new Map(), flat = !(e.hi || e.sh);
  const bright = (y) => {
    y = clamp(y, 0, height - 1);
    let row = rows.get(y);
    if (!row) {
      row = new Float32Array(width);
      for (let i = 0, s = y * width * 3; i < width; i++, s += 3) row[i] = (out[s] * LUMA[0] + out[s + 1] * LUMA[1] + out[s + 2] * LUMA[2]) / top;
      rows.set(y, row);
    }
    return row;
  };
  const tile = grainTile(), cell = grainCell(e) * L, grain = e.gr / 100 * .5 * seen(grainCell(e), L), wrap = NOISE - 1;
  const speck = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, A = (j & wrap) * NOISE, B = ((j + 1) & wrap) * NOISE, m = i & wrap, n = (i + 1) & wrap;
    return ((tile[A + m] * (1 - u) + tile[A + n] * u) * (1 - v) + (tile[B + m] * (1 - u) + tile[B + n] * u) * v) / 255 - .50196;
  };
  for (let j = 0, o = 0; j < height; j++) {
    let mid, over, under;
    if (sharp) { over = bright(j - reach); under = bright(j + reach); mid = bright(j); rows.delete(j - reach - 1); if (j + reach >= height) bright(height - 1); }
    for (let i = 0; i < width; i++, o += 3) {
      let R = out[o] / top, G = out[o + 1] / top, B = out[o + 2] / top;
      if (sharp) {
        const d = (mid[i] - (over[i] + under[i] + mid[i < reach ? 0 : i - reach] + mid[i + reach >= width ? width - 1 : i + reach]) / 4) * sharp;
        R = clamp(R + d, 0, 1); G = clamp(G + d, 0, 1); B = clamp(B + d, 0, 1);
      }
      R *= gain[0]; G *= gain[1]; B *= gain[2];
      if (!flat) { const m = lifts[Math.min(STEPS * 4, Math.round((R * LUMA[0] + G * LUMA[1] + B * LUMA[2]) * STEPS))]; R *= m; G *= m; B *= m; }
      R = curve(R); G = curve(G); B = curve(B);
      const l = R * LUMA[0] + G * LUMA[1] + B * LUMA[2];
      if (e.bw) { const t = warm * l * (1 - l) * 2; R = l + .16 * t; G = l + .03 * t; B = l - .17 * t; }
      else { R = l + (R - l) * sat; G = l + (G - l) * sat; B = l + (B - l) * sat; }
      if (grain) { const n = speck((ox + dx * i + ex * j) / cell, (oy + dy * i + ey * j) / cell) * grain * (.35 + l * (1 - l) * 2.6); R += n; G += n; B += n; }
      out[o] = clamp(R, 0, 1) * top + .5; out[o + 1] = clamp(G, 0, 1) * top + .5; out[o + 2] = clamp(B, 0, 1) * top + .5;
    }
    await breathe();
  }
  return { data: out, width, height };
}
