// Draws a scan with its edit on the graphics card, so a slider shows its effect at once. The finished picture is made
// by server/src/develop.js with the same sums, so change both together.
import { FINE, NOISE, gainOf, grainCell, grainTile, seen, sizeOf, toneOf } from '../../server/src/develop.js';

const TONES = 1024;
const VERTEX = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';
const FRAGMENT = `precision highp float;
varying vec2 v;
uniform sampler2D scan, tones, noise;
uniform vec2 px, mid, part, size; // the canvas in pixels; the middle and half the size of what to show; the scan's size
uniform vec3 gain;
uniform float sc, angle, flip, quarter, only, hi, sh, sat, bw, warm, sharp, near, grain, cell;
const vec3 LUMA = vec3(.2126, .7152, .0722);
float bright(vec2 u) { return dot(texture2D(scan, u).rgb, LUMA); }
float tone(float x) { return texture2D(tones, vec2((clamp(x, 0., 1.) * ${TONES - 1}. + .5) / ${TONES}., .5)).r; }
void main() {
  gl_FragColor = vec4(0.);
  vec2 o = mid + v * vec2(1., -1.) * px * .5 / sc;
  if (only > .5 && (abs(o.x - mid.x) > part.x || abs(o.y - mid.y) > part.y)) return;
  float c = cos(angle), s = sin(angle);
  vec2 r = vec2(o.x * c + o.y * s, -o.x * s + o.y * c);
  if (flip > .5) r.x = -r.x;
  if (quarter > 2.5) r = vec2(-r.y, r.x); else if (quarter > 1.5) r = -r; else if (quarter > .5) r = vec2(r.y, -r.x);
  vec2 u = r / size + .5;
  if (u.x < 0. || u.y < 0. || u.x > 1. || u.y > 1.) return;
  vec3 k = texture2D(scan, u).rgb;
  if (sharp > 0.) {
    vec2 d = vec2(near) / size;
    float round = (bright(u + vec2(d.x, 0.)) + bright(u - vec2(d.x, 0.)) + bright(u + vec2(0., d.y)) + bright(u - vec2(0., d.y))) * .25;
    k = clamp(k + (bright(u) - round) * sharp, 0., 1.);
  }
  k *= gain;
  float l = dot(k, LUMA), b = min(l, 1.);
  float up = sh * .84 * b * pow(1. - b, 2.2), down = hi > 0. ? hi * .5 * b * b * (1.15 - b) : hi * .28 * b * b * b;
  k *= l < .0001 ? 1. + sh * .84 : max(0., l + up + down) / l;
  k = vec3(tone(k.r), tone(k.g), tone(k.b));
  l = dot(k, LUMA);
  if (bw > .5) k = vec3(l) + vec3(.16, .03, -.17) * warm * l * (1. - l) * 2.; else k = mix(vec3(l), k, sat);
  if (grain > 0.) k += (texture2D(noise, r / cell / ${NOISE}. + .5 / ${NOISE}.).r - .50196) * grain * (.35 + l * (1. - l) * 2.6);
  gl_FragColor = vec4(clamp(k, 0., 1.), 1.);
}`;

export class Darkroom {
  constructor() {
    this.canvas = document.createElement('canvas');
    const gl = this.gl = this.canvas.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) throw new Error("Editing isn't available because this computer's graphics support is turned off.");
    const program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "The picture couldn't be drawn. Close the editor and open it again.");
      gl.attachShader(program, s);
    }
    gl.linkProgram(program); gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    const found = {};
    this.at = (n) => (found[n] ??= gl.getUniformLocation(program, n));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.tones = this.texture(gl.TEXTURE1);
    this.texture(gl.TEXTURE2, gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, NOISE, NOISE, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, grainTile());
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.at('scan'), 0); gl.uniform1i(this.at('tones'), 1); gl.uniform1i(this.at('noise'), 2);
    this.scans = new Map(); // name → { texture, shape, edge }
    this.biggest = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }

  texture(unit, wrap = this.gl.CLAMP_TO_EDGE) {
    const { gl } = this, t = gl.createTexture();
    gl.activeTexture(unit); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }

  /** Loads a picture under a name, in place of a smaller one there. Resolves to false if the editor closed meanwhile. */
  async load(name, src) {
    const img = new Image();
    img.src = src;
    try { await img.decode(); } catch { throw new Error("This scan couldn't be read. Check that its file is still there."); }
    if (this.closed) return false;
    const edge = Math.max(img.naturalWidth, img.naturalHeight), had = this.scans.get(name);
    if (had?.edge >= edge || edge > this.biggest) return true;
    const { gl } = this, texture = this.texture(gl.TEXTURE0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    if (had) gl.deleteTexture(had.texture);
    this.scans.set(name, { texture, edge, shape: img.naturalHeight / img.naturalWidth });
    return true;
  }
  forget(name) { const s = this.scans.get(name); if (s) { this.gl.deleteTexture(s.texture); this.scans.delete(name); } }

  /** Draws a loaded picture into a canvas of w by h pixels, sc of them to its long edge, around the spot `mid`. With `part` ({ w, h }) only that much shows. */
  paint(to, name, e, { w, h, sc, mid = { x: 0, y: 0 }, part }) {
    const { gl, at } = this, scan = this.scans.get(name);
    if (!scan) return;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const key = `${e.cu}|${e.co}`;
    if (key !== this.toned) {
      this.toned = key;
      const tone = toneOf(e), row = Uint8Array.from({ length: TONES }, (_, i) => Math.round(tone(i / (TONES - 1)) * 255));
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, TONES, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, row);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.bindTexture(gl.TEXTURE_2D, scan.texture);
    const cell = grainCell(e), set = {
      sc, angle: e.an * Math.PI / 180, flip: e.fl, quarter: e.q, only: part ? 1 : 0, hi: e.hi / 100, sh: e.sh / 100, sat: 1 + e.sa / 100, bw: e.bw, warm: e.to / 100,
      sharp: e.sp / 100 * 2.2 * seen(FINE, sc), near: Math.max(FINE, 1 / sc), grain: e.gr / 100 * .5 * seen(cell, sc), cell,
    };
    for (const [k, v] of Object.entries(set)) gl.uniform1f(at(k), v);
    gl.uniform2f(at('px'), w, h); gl.uniform2f(at('mid'), mid.x, mid.y); gl.uniform2f(at('part'), (part?.w || 0) / 2, (part?.h || 0) / 2);
    gl.uniform2f(at('size'), ...sizeOf({ q: 0 }, scan.shape)); gl.uniform3f(at('gain'), ...gainOf(e));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (to.width !== w || to.height !== h) { to.width = w; to.height = h; }
    const x = to.getContext('2d');
    x.clearRect(0, 0, w, h); x.drawImage(this.canvas, 0, 0);
  }

  close() { this.closed = true; this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
