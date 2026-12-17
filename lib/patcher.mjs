// dsh-desktop-tray-restart — version-pinned tray patch for DeepSeek Harness Desktop 0.3.0-rc.3.
// Zero dependencies. Works on the raw app.asar bytes: append a patched lib/main.js at the end
// and rewrite only that file's header entry (size / offset / integrity hash).
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.3.0-rc.3';
export const ORIGINAL_MAIN_SIZE = 1050174;
export const ORIGINAL_MAIN_SHA = '16a8072b06d3ffe223ae938053626ab507816d9a341be6ffe4264e4f9178d782';
export const ORIGINAL_MAIN_OFFSET = 236625846;
export const ORIGINAL_ARCHIVE_SIZE = 244850868;
export const PATCHED_MAIN_SIZE = 1051752;
export const PATCHED_MAIN_SHA = '6ad27025ead39c566b0099b04d9802ed2887d224e1a6648029ecf7e1564baf5a';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OPS = JSON.parse(fs.readFileSync(path.join(HERE, 'patch-ops.json'), 'utf8'));

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function stateDir() {
  return process.env.DSH_TRAY_RESTART_STATE || path.join(os.homedir(), '.dsh', 'dsh-desktop-tray-restart');
}

/** Find the installed app.asar on Windows desktop builds. */
export function defaultAsarPath() {
  const candidates = [];
  if (process.env.DSH_DESKTOP_APP_ASAR) candidates.push(process.env.DSH_DESKTOP_APP_ASAR);
  const install = process.env.DSH_INSTALL_DIR;
  if (install) {
    const marker = install.indexOf('app.asar');
    if (marker > 0) candidates.push(install.slice(0, marker + 'app.asar'.length));
  }
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'app.asar'));
  const exe = process.execPath || '';
  if (/deepseek harness/i.test(exe)) candidates.push(path.join(path.dirname(exe), 'resources', 'app.asar'));
  if (process.platform === 'win32') {
    candidates.push(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'DeepSeek Harness', 'resources', 'app.asar'));
  }
  for (const candidate of candidates) {
    try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* keep looking */ }
  }
  return undefined;
}

/** Apply the checked-in text operations to the exact 0.3.0-rc.3 lib/main.js text. */
export function buildPatchedMain(originalText) {
  if (sha256(Buffer.from(originalText, 'utf8')) !== ORIGINAL_MAIN_SHA) {
    throw new Error('lib/main.js is not the supported 0.3.0-rc.3 original');
  }
  let out = '';
  let cursor = 0;
  for (const op of OPS.ops) {
    if (op.start < cursor || op.end < op.start) throw new Error('invalid patch operation order');
    out += originalText.slice(cursor, op.start) + op.new;
    cursor = op.end;
  }
  out += originalText.slice(cursor);
  const bytes = Buffer.from(out, 'utf8');
  if (bytes.length !== PATCHED_MAIN_SIZE || sha256(bytes) !== PATCHED_MAIN_SHA) {
    throw new Error('patched main.js failed its size/hash self-check');
  }
  return bytes;
}

function readHeader(fd) {
  const first = Buffer.alloc(8);
  fs.readSync(fd, first, 0, 8, 0);
  const prefix = first.readUInt32LE(0);
  const headerSize = first.readUInt32LE(4);
  if (prefix !== 4 || headerSize <= 0 || headerSize > 64 * 1024 * 1024) throw new Error('not an asar archive');
  const headerPickle = Buffer.alloc(headerSize);
  fs.readSync(fd, headerPickle, 0, headerSize, 8);
  const payloadSize = headerPickle.readUInt32LE(0);
  const stringLength = headerPickle.readUInt32LE(4);
  if (payloadSize + 4 !== headerSize || 8 + stringLength > headerPickle.length) throw new Error('unexpected asar header layout');
  const headerJson = headerPickle.subarray(8, 8 + stringLength);
  const header = JSON.parse(headerJson.toString('utf8'));
  const node = header?.files?.lib?.files?.['main.js'];
  if (!node || typeof node.size !== 'number' || typeof node.offset !== 'string') throw new Error('lib/main.js entry missing from asar header');
  return { headerSize, headerPickle, headerJson, header, node };
}

function readAt(fd, position, length) {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = fs.readSync(fd, buffer, read, length - read, position + read);
    if (n === 0) throw new Error('unexpected end of app.asar');
    read += n;
  }
  return buffer;
}

function readMain(fd, headerSize, node) {
  return readAt(fd, 8 + headerSize + Number(node.offset), node.size);
}

/** Pure read-only inspection of an app.asar file. Never writes. */
export function inspectArchive(asarPath) {
  const info = { asarPath, appVersion: VERSION };
  if (!asarPath || !fs.existsSync(asarPath)) return { ...info, status: 'not-desktop', reason: 'app.asar not found' };
  let fd;
  try {
    fd = fs.openSync(asarPath, 'r');
    const archiveSize = fs.fstatSync(fd).size;
    const { headerSize, header, node } = readHeader(fd);
    info.archiveSize = archiveSize;
    info.headerSize = headerSize;
    info.main = { size: node.size, offset: node.offset, sha256: node.integrity?.hash };
    const body = readMain(fd, headerSize, node);
    const digest = sha256(body);
    if (node.size === PATCHED_MAIN_SIZE && node.integrity?.hash === PATCHED_MAIN_SHA && digest === PATCHED_MAIN_SHA) {
      return { ...info, status: 'patched', sha256: digest };
    }
    if (archiveSize === ORIGINAL_ARCHIVE_SIZE && node.size === ORIGINAL_MAIN_SIZE
      && Number(node.offset) === ORIGINAL_MAIN_OFFSET && digest === ORIGINAL_MAIN_SHA) {
      buildPatchedMain(body.toString('utf8'));
      return { ...info, status: 'patchable', sha256: digest };
    }
    return { ...info, status: 'unsupported', sha256: digest, reason: 'not the DeepSeek Harness Desktop 0.3.0-rc.3 app.asar this patch was built for' };
  } catch (error) {
    return { ...info, status: 'unsupported', reason: String(error && error.message || error) };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * Idempotently patch a supported app.asar. Returns { status, changed, ... }.
 * status: patched | would-patch | unchanged-original | unsupported | restored | would-restore
 */
export function ensurePatched(asarPath = defaultAsarPath(), options = {}) {
  const dryRun = options.dryRun === true;
  const state = inspectArchive(asarPath);
  if (state.status === 'patched') return { ...state, changed: false };
  if (state.status !== 'patchable') return { ...state, changed: false };

  let fd;
  try {
    fd = fs.openSync(asarPath, 'r+');
    const archiveSize = fs.fstatSync(fd).size;
    const { headerSize, headerJson, header, node } = readHeader(fd);
    const base = 8 + headerSize;
    const originalBody = readMain(fd, headerSize, node);
    if (sha256(originalBody) !== ORIGINAL_MAIN_SHA || archiveSize !== ORIGINAL_ARCHIVE_SIZE) {
      return { ...state, status: 'unsupported', changed: false, reason: 'archive changed while checking' };
    }
    const patched = buildPatchedMain(originalBody.toString('utf8'));

    if (dryRun) return { ...state, status: 'would-patch', changed: false };

    // Back up the original header and main.js once, so restore can always return the untouched archive.
    const backupDir = path.join(stateDir(), 'backup-0.3.0-rc.3');
    const headerFile = path.join(backupDir, 'app.asar.header.original.bin');
    const mainFile = path.join(backupDir, 'main.js.original');
    fs.mkdirSync(backupDir, { recursive: true });
    if (!fs.existsSync(headerFile)) fs.writeFileSync(headerFile, Buffer.concat([Buffer.from([4, 0, 0, 0]), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(headerSize); return b; })(), readAt(fd, 8, headerSize)]));
    if (!fs.existsSync(mainFile)) fs.writeFileSync(mainFile, originalBody);

    const jsonText = headerJson.toString('utf8');
    const oldFragment = '"main.js":{"size":' + ORIGINAL_MAIN_SIZE + ',"offset":"' + ORIGINAL_MAIN_OFFSET + '","integrity":{"algorithm":"SHA256","hash":"' + ORIGINAL_MAIN_SHA + '","blockSize":4194304,"blocks":["' + ORIGINAL_MAIN_SHA + '"]}}';
    const newOffset = archiveSize - base;
    const newFragment = '"main.js":{"size":' + PATCHED_MAIN_SIZE + ',"offset":"' + newOffset + '","integrity":{"algorithm":"SHA256","hash":"' + PATCHED_MAIN_SHA + '","blockSize":4194304,"blocks":["' + PATCHED_MAIN_SHA + '"]}}';
    if (jsonText.indexOf(oldFragment) !== jsonText.lastIndexOf(oldFragment)) throw new Error('could not uniquely locate the main.js header entry');
    if (Buffer.byteLength(oldFragment) !== Buffer.byteLength(newFragment)) throw new Error('header entry length would change');
    const charIndex = jsonText.indexOf(oldFragment);
    const fragmentOffset = 16 + Buffer.byteLength(jsonText.slice(0, charIndex), 'utf8');
    let appended = false;
    try {
      fs.writeSync(fd, patched, 0, patched.length, archiveSize);
      appended = true;
      fs.fsyncSync(fd);
      fs.writeSync(fd, Buffer.from(newFragment, 'utf8'), 0, Buffer.byteLength(newFragment), fragmentOffset);
      fs.fsyncSync(fd);
    } catch (error) {
      try { fs.ftruncateSync(fd, archiveSize); fs.writeSync(fd, headerJson, 0, headerJson.length, 16); fs.fsyncSync(fd); } catch { /* best effort */ }
      throw error;
    }
    if (!appended) throw new Error('append did not run');
    return { ...state, status: 'patched', changed: true, archiveSize: archiveSize + patched.length, note: 'restart DeepSeek Harness once more to load the new tray menu' };
  } catch (error) {
    return { ...state, status: 'error', changed: false, reason: String(error && error.message || error) };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/** Restore the exact original header and truncate appended bytes. Requires a backup made by ensurePatched. */
export function restoreArchive(asarPath = defaultAsarPath(), options = {}) {
  const backupDir = path.join(stateDir(), 'backup-0.3.0-rc.3');
  const headerFile = path.join(backupDir, 'app.asar.header.original.bin');
  const mainFile = path.join(backupDir, 'main.js.original');
  if (!fs.existsSync(headerFile) || !fs.existsSync(mainFile)) return { status: 'no-backup', changed: false, asarPath };
  const state = inspectArchive(asarPath);
  const originalMain = fs.readFileSync(mainFile);
  if (sha256(originalMain) !== ORIGINAL_MAIN_SHA) return { status: 'no-backup', changed: false, reason: 'backup is not the supported original' };
  if (state.status === 'patchable' && state.archiveSize === ORIGINAL_ARCHIVE_SIZE) return { status: 'original', changed: false, asarPath };
  if (state.status !== 'patched') return { status: 'unsupported', changed: false, reason: 'archive is not the patched 0.3.0-rc.3 build' };
  if (options.dryRun === true) return { status: 'would-restore', changed: false, asarPath };
  let fd;
  try {
    fd = fs.openSync(asarPath, 'r+');
    const backup = fs.readFileSync(headerFile);
    fs.writeSync(fd, backup, 0, backup.length, 0);
    fs.ftruncateSync(fd, ORIGINAL_ARCHIVE_SIZE);
    fs.fsyncSync(fd);
    return { status: 'restored', changed: true, asarPath };
  } catch (error) {
    return { ...state, status: 'error', changed: false, reason: String(error && error.message || error) };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

// Command-line entry: node lib/patcher.mjs [status|apply|restore] [--dry-run] [--asar <path>]
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const command = args.find((arg) => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--asar') || 'status';
  const asarArg = args.includes('--asar') ? args[args.indexOf('--asar') + 1] : undefined;
  const asarPath = asarArg || defaultAsarPath();
  const dryRun = args.includes('--dry-run');
  const result = command === 'apply' ? ensurePatched(asarPath, { dryRun })
    : command === 'restore' ? restoreArchive(asarPath, { dryRun })
    : inspectArchive(asarPath);
  console.log(JSON.stringify({ command, dryRun, ...result }, null, 2));
  if (['error', 'unsupported', 'no-backup'].includes(result.status)) process.exitCode = 1;
}
