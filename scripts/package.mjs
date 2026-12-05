import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { verifyBothBuilds } from './verify-package.mjs';

const root = path.resolve(import.meta.dirname, '..');
const releaseDir = path.join(root, 'release');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xff];
  }
  return (c ^ -1) >>> 0;
}

function dosDateTime(mtimeMs) {
  const d = new Date(mtimeMs);
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time: time & 0xffff, date: date & 0xffff };
}

function listFiles(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  walk(dir);
  return out.sort((a, b) => a.localeCompare(b));
}

/** Minimal, dependency-free ZIP writer (deflate, no external tools). */
function writeZip(sourceDir, outputFile) {
  const files = listFiles(sourceDir);
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const name = path.relative(sourceDir, file).split(path.sep).join('/');
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = fs.readFileSync(file);
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const crc = crc32(raw);
    const { time, date } = dosDateTime(fs.statSync(file).mtimeMs);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, deflated);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(deflated.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += local.length + nameBuf.length + deflated.length;
  }

  const centralSize = central.reduce((sum, buf) => sum + buf.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, Buffer.concat([...chunks, ...central, eocd]));
  console.log(`${path.basename(outputFile)}: ${files.length} files, ${(fs.statSync(outputFile).size / 1024 / 1024).toFixed(2)} MB`);
}

const privateSieve = process.argv.includes('--private-sieve');
const verified = verifyBothBuilds(root, { privateSieve });
console.log(`Package contract passed: desktop ${verified.desktop} files; Android ${verified.android} files.`);

for (const [dir, label] of [
  ['dist', 'chrome-edge-desktop'],
  ['dist-edge-android', 'edge-android'],
]) {
  const source = path.join(root, dir);
  if (!fs.existsSync(source)) throw new Error(`Missing ${dir}. Run npm run build first.`);
  writeZip(source, path.join(releaseDir, ...(privateSieve ? ['private'] : []), `feedsculpt-${version}-${label}${privateSieve ? '-PRIVATE' : ''}.zip`));
}
