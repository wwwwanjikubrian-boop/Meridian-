// ============================================================================
// SERVER LAYER — Sanitized Full-App Source ZIP Exporter (Zero External Deps)
// Builds a standard PKZIP archive of the entire application codebase for
// operator inspection while strictly excluding secrets, runtime vaults,
// .env files, keys, node_modules, and build artifacts.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '../..');

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.aistudio',
  '.vscode',
  '.idea',
  '.next',
]);

const MAX_FILE_BYTES = 6 * 1024 * 1024;
const MAX_TOTAL_FILES = 1500;

function isExcludedFileName(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith('.env') && lower !== '.env.example') return true;
  if (
    lower.endsWith('.key') ||
    lower.endsWith('.pem') ||
    lower.endsWith('.p12') ||
    lower.endsWith('.pfx') ||
    lower.endsWith('.zip') ||
    lower.endsWith('.log') ||
    lower.endsWith('.sqlite') ||
    lower.endsWith('.db')
  ) {
    return true;
  }
  if (
    lower.includes('runtime-state') ||
    lower.includes('autopilot-state') ||
    lower.includes('telegram-config') ||
    lower.includes('tg-master')
  ) {
    return true;
  }
  return false;
}

// Precompute IEEE 802.3 CRC-32 table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const mins = date.getMinutes();
  const secs = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((mins & 0x3f) << 5) | (secs & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

interface CollectedEntry {
  relPath: string;
  data: Buffer;
  mtime: Date;
}

function collectAppFiles(): CollectedEntry[] {
  const entries: CollectedEntry[] = [];

  const walk = (dir: string, prefix: string): void => {
    if (entries.length >= MAX_TOTAL_FILES) return;
    const dirents = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const d of dirents) {
      if (entries.length >= MAX_TOTAL_FILES) break;
      if (d.isSymbolicLink()) continue;
      const relPath = prefix ? `${prefix}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (EXCLUDED_DIRS.has(d.name) || relPath === 'data') continue;
        walk(path.join(dir, d.name), relPath);
        continue;
      }
      if (!d.isFile()) continue;
      if (isExcludedFileName(d.name)) continue;

      const absPath = path.join(dir, d.name);
      const resolved = path.resolve(absPath);
      if (!resolved.startsWith(APP_ROOT + path.sep) && resolved !== APP_ROOT) continue;

      const stat = fs.statSync(resolved);
      if (stat.size > MAX_FILE_BYTES) continue;

      entries.push({
        relPath: prefix ? `${prefix}/${d.name}` : d.name,
        data: fs.readFileSync(resolved),
        mtime: stat.mtime,
      });
    }
  };

  walk(APP_ROOT, '');
  return entries;
}

export interface SourceZipBuildResult {
  zipBuffer: Buffer;
  fileCount: number;
  rawBytes: number;
  zipBytes: number;
  filename: string;
}

export function buildSanitizedSourceZip(): SourceZipBuildResult {
  const entries = collectAppFiles();
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];

  let offset = 0;
  let rawBytes = 0;

  for (const entry of entries) {
    const zipPath = `trading-ultimate-pro/${entry.relPath}`;
    const nameBuf = Buffer.from(zipPath, 'utf8');
    const raw = entry.data;
    rawBytes += raw.length;

    const crc = crc32(raw);
    const compressed = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = compressed.length < raw.length;
    const payload = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const { dosTime, dosDate } = toDosDateTime(entry.mtime);

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.allocUnsafe(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed: 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const cdfh = Buffer.allocUnsafe(46);
    cdfh.writeUInt32LE(0x02014b50, 0);
    cdfh.writeUInt16LE(20, 4); // version made by
    cdfh.writeUInt16LE(20, 6); // version needed
    cdfh.writeUInt16LE(0x0800, 8); // UTF-8
    cdfh.writeUInt16LE(method, 10);
    cdfh.writeUInt16LE(dosTime, 12);
    cdfh.writeUInt16LE(dosDate, 14);
    cdfh.writeUInt32LE(crc, 16);
    cdfh.writeUInt32LE(payload.length, 20);
    cdfh.writeUInt32LE(raw.length, 24);
    cdfh.writeUInt16LE(nameBuf.length, 28);
    cdfh.writeUInt16LE(0, 30); // extra len
    cdfh.writeUInt16LE(0, 32); // comment len
    cdfh.writeUInt16LE(0, 34); // disk number start
    cdfh.writeUInt16LE(0, 36); // internal attrs
    cdfh.writeUInt32LE(0, 38); // external attrs
    cdfh.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(cdfh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.allocUnsafe(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const zipBuffer = Buffer.concat([...localParts, centralDirBuf, eocd]);
  const stamp = new Date().toISOString().slice(0, 10);

  return {
    zipBuffer,
    fileCount: entries.length,
    rawBytes,
    zipBytes: zipBuffer.length,
    filename: `trading-ultimate-pro-source-${stamp}.zip`,
  };
}
