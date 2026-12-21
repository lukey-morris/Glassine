// Downloads ExifTool into vendor/exiftool so it can be bundled with the desktop app.
//   macOS / Linux: the Perl distribution (run with the system Perl).
//   Windows:       the standalone exiftool.exe build (includes its own Perl).
// Usage: node scripts/fetch-exiftool.js [--platform=win|mac|linux] [--force]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const arg = process.argv.find((a) => a.startsWith('--platform='))?.split('=')[1];
const platform = arg || ({ win32: 'win', darwin: 'mac' }[process.platform] ?? 'linux');
const out = path.resolve('vendor/exiftool');
const marker = path.join(out, platform === 'win' ? 'exiftool.exe' : 'exiftool');
if (fs.existsSync(marker) && !process.argv.includes('--force')) {
  console.log('vendor/exiftool already present');
  process.exit(0);
}

async function download(url, file) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const meta = await (await fetch('https://fastapi.metacpan.org/v1/release/Image-ExifTool')).json();
const version = meta.version;
if (!version) throw new Error('Could not find the current ExifTool version on MetaCPAN');
// On Windows use the system bsdtar: Git's GNU tar, often first on PATH in Git Bash,
// reads "C:\\..." as a remote host and can't open zips.
const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const tar = process.platform === 'win32' && fs.existsSync(winTar) ? winTar : 'tar';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exiftool-'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

if (platform === 'win') {
  const zip = path.join(tmp, 'exiftool.zip');
  const url = `https://downloads.sourceforge.net/project/exiftool/exiftool-${version}_64.zip`;
  console.log('Downloading', url);
  await download(url, zip);
  execFileSync(tar, ['-xf', zip, '-C', tmp]); // bsdtar on Windows/macOS reads zip
  const dir = fs.readdirSync(tmp).find((d) => d.startsWith('exiftool-') && fs.statSync(path.join(tmp, d)).isDirectory()) || '.';
  const base = path.join(tmp, dir);
  const exe = fs.readdirSync(base).find((f) => /^exiftool.*\.exe$/i.test(f));
  if (!exe) throw new Error('exiftool .exe not found in the Windows package');
  fs.cpSync(path.join(base, exe), path.join(out, 'exiftool.exe'));
  fs.cpSync(path.join(base, 'exiftool_files'), path.join(out, 'exiftool_files'), { recursive: true });
} else {
  const tgz = path.join(tmp, 'exiftool.tar.gz');
  console.log('Downloading', meta.download_url);
  await download(meta.download_url, tgz);
  execFileSync(tar, ['-xzf', tgz, '-C', tmp]);
  const dir = fs.readdirSync(tmp).find((d) => d.startsWith('Image-ExifTool-'));
  fs.cpSync(path.join(tmp, dir, 'exiftool'), path.join(out, 'exiftool'));
  fs.cpSync(path.join(tmp, dir, 'lib'), path.join(out, 'lib'), { recursive: true });
  fs.chmodSync(path.join(out, 'exiftool'), 0o755);
}
fs.writeFileSync(path.join(out, 'VERSION'), version + '\n');
console.log(`ExifTool ${version} (${platform}) → ${out}`);
