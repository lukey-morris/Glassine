import { spawn } from 'node:child_process';
import { config } from './config.js';

/**
 * One long-lived ExifTool process in -stay_open mode. Commands are fed through
 * the -@ argfile on stdin (one argument per line), so no shell is involved and
 * no process is spawned per file or per tag. Commands run one at a time.
 */
export class ExifTool {
  constructor({ bin = config.exiftoolBin, binArgs = config.exiftoolArgs || [], configFile = config.exiftoolConfig } = {}) {
    this.bin = bin;
    this.binArgs = binArgs; // e.g. ['/path/to/exiftool'] when bin is perl
    this.configFile = configFile;
    this.proc = null;
    this.seq = 0;
    this.chain = Promise.resolve();
  }

  start() {
    if (this.proc) return;
    const args = [...this.binArgs, '-config', this.configFile, '-stay_open', 'True', '-@', '-'];
    const proc = spawn(this.bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdin.on('error', () => {}); // surfaced via 'exit'/'error' below
    this.out = '';
    this.err = '';
    proc.stdout.on('data', (d) => { this.out += d; this.pump(); });
    proc.stderr.on('data', (d) => { this.err += d; this.pump(); });
    proc.on('exit', () => {
      if (this.proc === proc) this.proc = null;
      const p = this.pending;
      this.pending = null;
      if (p) p.reject(new Error('exiftool exited: ' + this.err.trim()));
    });
    proc.on('error', (e) => {
      if (this.proc === proc) this.proc = null;
      const p = this.pending;
      this.pending = null;
      if (p) p.reject(e);
    });
    this.proc = proc;
  }

  pump() {
    const p = this.pending;
    if (!p) return;
    const oi = this.out.indexOf(p.marker);
    const ei = this.err.indexOf(p.marker);
    if (oi === -1 || ei === -1) return;
    const stdout = this.out.slice(0, oi);
    const stderr = this.err.slice(0, ei);
    this.out = this.out.slice(oi + p.marker.length).replace(/^\r?\n/, '');
    this.err = this.err.slice(ei + p.marker.length).replace(/^\r?\n/, '');
    this.pending = null;
    p.resolve({ stdout, stderr });
  }

  /** Run one ExifTool command. `args` is an array; each element becomes one argfile line. */
  run(args) {
    if (this.closed) return Promise.reject(new Error('Glassine is closing')); // starting again now would leave it running
    const job = this.chain.then(() => this._run(args));
    this.chain = job.catch(() => {});
    return job;
  }

  _run(args) {
    for (const a of args) {
      if (/[\r\n]/.test(String(a))) throw new Error('exiftool argument contains a newline');
    }
    this.start();
    const n = ++this.seq;
    const marker = `{ready${n}}`;
    return new Promise((resolve, reject) => {
      this.pending = { marker, resolve, reject };
      // -echo4 prints the marker on stderr after the command, so both streams can be split.
      const lines = [...args.map(String), '-echo4', marker, `-execute${n}`];
      this.proc.stdin.write(lines.join('\n') + '\n');
    });
  }

  async readJson(absPath) {
    const { stdout, stderr } = await this.run(['-j', '-G', '-charset', 'filename=utf8', absPath]);
    if (!stdout.trim()) throw new Error(stderr.trim() || 'exiftool returned nothing');
    return JSON.parse(stdout)[0];
  }

  async version() {
    const { stdout } = await this.run(['-ver']);
    return stdout.trim();
  }

  async close() {
    this.closed = true;
    if (!this.proc) return;
    const proc = this.proc;
    await this.chain;
    proc.stdin.write('-stay_open\nFalse\n');
    proc.stdin.end();
    await new Promise((r) => { proc.once('exit', r); setTimeout(r, 2000); });
    this.proc = null;
  }
}
