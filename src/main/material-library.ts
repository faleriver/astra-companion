import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants, createWriteStream } from 'node:fs';
import { link, mkdtemp, open, realpath, rm, stat, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { MaterialLibraryItem, MaterialLibraryKind, MaterialLibraryPage, MaterialLibraryQuery,
  MaterialLibraryPreview } from '../shared/material-library';

type Root = 'drive' | 'project' | 'pictures';
type Entry = MaterialLibraryItem & { root: Root; relativePath: string; thumbnailPath?: string };
type Options = {
  indexPath: string;
  roots: Record<Root, string>;
  reveal(path: string): void;
  selectExportPath(suggestedName: string): Promise<string | undefined>;
};

const MiB = 1024 * 1024;
const maxImageBytes = 24 * MiB;
const maxVideoBytes = 16 * MiB;
const maxTextBytes = 128 * 1024;
const maxThumbnailBytes = 2 * MiB;
const maxExportBytes = 2 * 1024 * MiB;
const maxIndexBytes = 48 * MiB;
const kinds = new Set<MaterialLibraryKind>(['image', 'video', 'text', 'archive', 'file']);
const imageFormats = new Map([['.png', 'image/png'], ['.webp', 'image/webp'], ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif']]);
const videoFormats = new Map([['.mp4', 'video/mp4'], ['.m4v', 'video/mp4'], ['.webm', 'video/webm']]);
const textFormats = new Set(['.txt', '.md', '.json', '.csv', '.tsv', '.yaml', '.yml', '.toml', '.log', '.ini',
  '.conf', '.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs', '.py', '.sh', '.patch', '.tap', '.html', '.svg', '.css']);

const ZIP_READER = `import os, stat, sys, zipfile
name, raw_limit, mode = sys.argv[1:4]
limit = int(raw_limit)
with os.fdopen(3, 'rb') as archive, zipfile.ZipFile(archive) as z:
    item = z.getinfo(name)
    if item.file_size > limit and mode != 'text':
        raise SystemExit(3)
    if (item.is_dir() or item.filename != name or stat.S_ISLNK(item.external_attr >> 16)
            or sum(part.filename == name for part in z.infolist()) != 1):
        raise ValueError('unavailable member')
    with z.open(item) as source:
        remaining = min(item.file_size, limit)
        while remaining:
            chunk = source.read(min(remaining, 65536))
            if not chunk:
                raise ValueError('incomplete member')
            sys.stdout.buffer.write(chunk)
            remaining -= len(chunk)
`;

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function string(value: unknown, limit: number): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= limit && !value.includes('\0') ? value : undefined;
}

function safeRelative(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 2048 && !/[\\:\u0000-\u001f]/.test(value)
    && value.split('/').every(part => part && part !== '.' && part !== '..');
}

function projectMaterial(path: string): boolean {
  return path.startsWith('output/astra-cubism-production/') || path.startsWith('output/astra-palm-performance/')
    || path.startsWith('output/astra-master-v2-20261114/phase0/')
    || /^apps\/desktop\/src\/renderer\/(?:public\/characters\/white-dragon[^/]*\/|src\/assets\/white-dragon[^/]*\/)/.test(path)
    || /^apps\/desktop\/src\/renderer\/src\/assets\/white-dragon[^/]*\.(?:webp|png|json)$/.test(path)
    || path === 'apps/desktop/src/renderer/public/characters/white-dragon.png';
}

function picturesMaterial(path: string): boolean {
  return path.startsWith('astra/') || path.startsWith('Astra_TwoPass_补齐_20261114/')
    || path === '00_READ_FIRST_两轮交付与验收范围.md'
    || /^drive-download-20261111T132031Z-1-00[123]\.zip$/.test(path);
}

function thumbnailMaterial(path: string): boolean {
  return path.startsWith('output/astra-cubism-production/material-library/thumbnails/')
    || path.startsWith('output/astra-master-v2-20261114/material-library/thumbnails/');
}

function materialEntry(value: unknown): Entry | undefined {
  const item = object(value);
  if (!item) return;
  const id = string(item.id, 150), group = string(item.group, 90), label = string(item.label, 350);
  const { root, relativePath, kind, size, member, thumbnailPath } = item;
  if (!id || !/^[\w.:-]+$/u.test(id) || !group || !label || (root !== 'drive' && root !== 'project' && root !== 'pictures')
    || !safeRelative(relativePath) || (root === 'project' && !projectMaterial(relativePath))
    || (root === 'pictures' && !picturesMaterial(relativePath))
    || typeof kind !== 'string' || !kinds.has(kind as MaterialLibraryKind)
    || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0
    || (member !== undefined && (!safeRelative(member) || extname(relativePath).toLowerCase() !== '.zip'))) return;
  const canvas = Array.isArray(item.canvas) && item.canvas.length === 2
    && item.canvas.every(n => Number.isSafeInteger(n) && n > 0 && n < 100000) ? item.canvas as [number, number] : undefined;
  return { id, group, label, root, relativePath,
    sha256: typeof item.sha256 === 'string' && /^[a-f0-9]{64}$/.test(item.sha256) ? item.sha256 : undefined,
    canvas, coordinateSpace: string(item.coordinateSpace, 100), coordinateNote: string(item.coordinateNote, 700),
    status: ['static', 'reference', 'source', 'recording'].includes(String(item.status)) ? item.status as Entry['status'] : 'source',
    runtimeStatus: item.runtimeStatus === 'linked' && item.action === 'palm-explain' ? 'linked' : 'unverified',
    kind: kind as MaterialLibraryKind, size, member,
    action: string(item.action, 90), expression: string(item.expression, 90), description: string(item.description, 1200),
    featured: item.featured === true || undefined,
    thumbnailPath: safeRelative(thumbnailPath) && thumbnailMaterial(thumbnailPath) ? thumbnailPath : undefined };
}

function publicItem({ root: _root, relativePath: _path, thumbnailPath, ...item }: Entry): MaterialLibraryItem {
  return { ...item, sourceLocation: `${_root}:${_path}${item.member ? `!/${item.member}` : ''}`, hasThumbnail: thumbnailPath ? true : undefined };
}

function inside(root: string, path: string): boolean {
  const rest = relative(root, path);
  return rest !== '' && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}

async function safeFile(root: string, path: string, allowed?: (path: string) => boolean): Promise<{ handle: FileHandle; path: string }> {
  const folder = await realpath(root);
  const file = await realpath(join(folder, path));
  const valid = (candidate: string) => inside(folder, candidate) && (!allowed || allowed(relative(folder, candidate)));
  if (!valid(file)) throw new Error('MATERIAL_NOT_AVAILABLE');
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await realpath(process.platform === 'linux' ? `/proc/self/fd/${handle.fd}` : file);
    if (!valid(opened) || !(await handle.stat()).isFile()) throw new Error('MATERIAL_NOT_AVAILABLE');
    return { handle, path: opened };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function readBounded(handle: FileHandle, limit: number, partial: boolean): Promise<Buffer> {
  const size = (await handle.stat()).size;
  if (!partial && size > limit) throw new Error('MATERIAL_TOO_LARGE');
  const buffer = Buffer.alloc(Math.min(size, limit));
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  return buffer.subarray(0, offset);
}

function zipReader(file: FileHandle, member: string, limit: number, mode: 'media' | 'text' | 'export') {
  const child = spawn('/usr/bin/python3', ['-I', '-S', '-c', ZIP_READER, member, String(limit), mode],
    { stdio: ['ignore', 'pipe', 'ignore', file.fd], shell: false });
  const timeout = setTimeout(() => child.kill('SIGKILL'), mode === 'export' ? 90_000 : 10_000);
  timeout.unref();
  const done = new Promise<void>((fulfill, reject) => {
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) fulfill();
      else reject(new Error(code === 3 ? 'MATERIAL_TOO_LARGE' : 'MATERIAL_NOT_AVAILABLE'));
    });
  }).finally(() => clearTimeout(timeout));
  return { child, done };
}

async function readMember(handle: FileHandle, member: string, limit: number, mode: 'media' | 'text'): Promise<Buffer> {
  const { child, done } = zipReader(handle, member, limit, mode);
  const consume = async () => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of child.stdout!) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > limit) {
        child.kill('SIGKILL');
        throw new Error('MATERIAL_TOO_LARGE');
      }
      chunks.push(buffer);
    }
    return Buffer.concat(chunks, bytes);
  };
  const reading = consume();
  try {
    const [data] = await Promise.all([reading, done]);
    return data;
  } catch (error) {
    child.kill('SIGKILL');
    await Promise.allSettled([reading, done]);
    throw error;
  }
}

function mediaMatches(bytes: Buffer, mime: string): boolean {
  const pixels = (width: number, height: number) => width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 16_777_216;
  if (mime === 'image/png') return bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    && pixels(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  if (mime === 'image/gif') return bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))
    && pixels(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
  if (mime === 'image/jpeg') {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
    let cursor = 2;
    while (cursor + 4 < bytes.length) {
      if (bytes[cursor++] !== 0xff) return false;
      while (bytes[cursor] === 0xff) cursor++;
      const marker = bytes[cursor++];
      if (marker === 0xda || marker === 0xd9) return false;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (cursor + 2 > bytes.length) return false;
      const length = bytes.readUInt16BE(cursor);
      if (length < 2 || cursor + length > bytes.length) return false;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        return length >= 7 && pixels(bytes.readUInt16BE(cursor + 5), bytes.readUInt16BE(cursor + 3));
      }
      cursor += length;
    }
    return false;
  }
  if (mime === 'image/webp') {
    if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return false;
    const chunk = bytes.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return pixels(bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1);
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const value = bytes.readUInt32LE(21);
      return pixels((value & 0x3fff) + 1, ((value >>> 14) & 0x3fff) + 1);
    }
    return chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a
      && pixels(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff);
  }
  if (mime === 'video/mp4') return bytes.toString('ascii', 4, 8) === 'ftyp';
  return mime === 'video/webm' && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
}

export function createMaterialLibrary(options: Options) {
  let catalog: { version: string; entries: Entry[]; byId: Map<string, Entry>; duplicates: Map<string, number> } | undefined;

  async function load() {
    let info;
    try { info = await stat(options.indexPath); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('MATERIAL_NOT_READY');
      throw error;
    }
    if (!info.isFile() || info.size > maxIndexBytes) throw new Error('MATERIAL_NOT_READY');
    const version = `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    if (catalog?.version === version) return catalog;
    const file = await open(options.indexPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let raw;
    try {
      if (!(await file.stat()).isFile()) throw new Error('MATERIAL_NOT_READY');
      raw = object(JSON.parse((await readBounded(file, maxIndexBytes, false)).toString('utf8')));
    } catch { throw new Error('MATERIAL_NOT_READY'); }
    finally { await file.close(); }
    if (![1, 2].includes(Number(raw?.version)) || !Array.isArray(raw?.entries)) throw new Error('MATERIAL_NOT_READY');
    const byId = new Map<string, Entry>();
    for (const value of raw.entries) {
      const entry = materialEntry(value);
      if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
    }
    const entries = [...byId.values()].sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
    const duplicates = new Map<string, number>();
    for (const entry of entries) { const key = entry.sha256 ?? entry.id; duplicates.set(key, (duplicates.get(key) ?? 0) + 1); }
    return catalog = { version, entries, byId, duplicates };
  }

  async function lookup(id: unknown): Promise<Entry> {
    const entry = typeof id === 'string' && (await load()).byId.get(id);
    if (!entry) throw new Error('MATERIAL_NOT_AVAILABLE');
    return entry;
  }

  function openEntry(entry: Entry) {
    return safeFile(options.roots[entry.root], entry.relativePath, entry.root === 'project' ? projectMaterial : entry.root === 'pictures' ? picturesMaterial : undefined);
  }

  return {
    async list(request: MaterialLibraryQuery = {}): Promise<MaterialLibraryPage> {
      const { entries, byId, duplicates } = await load();
      const input = object(request) ?? {};
      const query = string(input.query, 160)?.trim().toLowerCase() ?? '';
      const group = string(input.group, 90);
      const archiveId = string(input.archiveId, 150);
      const duplicateOf = string(input.duplicateOf, 150);
      const duplicate = duplicateOf ? byId.get(duplicateOf) : undefined;
      if (duplicateOf && !duplicate) throw new Error('MATERIAL_NOT_AVAILABLE');
      const archive = archiveId ? byId.get(archiveId) : undefined;
      if (archiveId && (!archive || archive.kind !== 'archive' || archive.member)) throw new Error('MATERIAL_NOT_AVAILABLE');
      const limit = typeof input.limit === 'number' && Number.isInteger(input.limit) ? Math.max(1, Math.min(120, input.limit)) : 48;
      const offset = typeof input.offset === 'number' && Number.isSafeInteger(input.offset) ? Math.max(0, input.offset) : 0;
      const visible = entries.filter(entry => duplicate ? (entry.sha256 ?? entry.id) === (duplicate.sha256 ?? duplicate.id) : archive ? entry.member && entry.root === archive.root && entry.relativePath === archive.relativePath
        : query || input.featured === true || !entry.member);
      const matched = visible.filter(entry => (!input.kind || entry.kind === input.kind) && (input.featured !== true || entry.featured)
        && (!query || [entry.label, entry.group, entry.description, entry.member, entry.relativePath].some(part => part?.toLowerCase().includes(query))));
      const unique = new Set<string>();
      const filtered = matched.filter(entry => {
        if (archive || duplicate) return true;
        const key = entry.sha256 ?? entry.id;
        if (unique.has(key)) return false;
        unique.add(key); return true;
      });
      const groups = new Map<string, number>();
      for (const entry of filtered) groups.set(entry.group, (groups.get(entry.group) ?? 0) + 1);
      const matches = group ? filtered.filter(entry => entry.group === group) : filtered;
      return { entries: matches.slice(offset, offset + limit).map(entry => ({ ...publicItem(entry), duplicateCount: duplicates.get(entry.sha256 ?? entry.id) ?? 1 })), total: matches.length, totalCatalog: entries.length, totalUnique: duplicates.size,
        groups: Array.from(groups, ([group, count]) => ({ group, count })), offset, limit,
        archive: archive ? { id: archive.id, label: archive.label } : undefined,
        duplicates: duplicate ? { id: duplicate.id, label: duplicate.label } : undefined };
    },
    async preview(id: unknown, thumbnail = false): Promise<MaterialLibraryPreview> {
      const entry = await lookup(id);
      const path = thumbnail === true ? entry.thumbnailPath : entry.member ?? entry.relativePath;
      if (!path) throw new Error('MATERIAL_NOT_AVAILABLE');
      const ext = extname(path).toLowerCase();
      const kind = thumbnail === true ? 'image' : entry.kind;
      const mime = kind === 'image' ? imageFormats.get(ext) : kind === 'video' ? videoFormats.get(ext) : undefined;
      const text = kind === 'text' && textFormats.has(ext);
      if (!mime && !text) throw new Error('MATERIAL_PREVIEW_UNSUPPORTED');
      const limit = text ? maxTextBytes + 1 : thumbnail === true ? maxThumbnailBytes : kind === 'video' ? maxVideoBytes : maxImageBytes;
      const opened = thumbnail === true ? await safeFile(options.roots.project, path, thumbnailMaterial) : await openEntry(entry);
      try {
        const data = entry.member && thumbnail !== true ? await readMember(opened.handle, entry.member, limit, text ? 'text' : 'media')
          : await readBounded(opened.handle, limit, text);
        const actualSha256 = thumbnail !== true && (!text || data.length <= maxTextBytes)
          ? createHash('sha256').update(data).digest('hex') : undefined;
        const integrity = actualSha256 ? { actualSha256, sourceChanged: entry.sha256 ? actualSha256 !== entry.sha256 : undefined } : {};
        if (text) {
          if (data.includes(0)) throw new Error('MATERIAL_PREVIEW_UNSUPPORTED');
          return { kind: 'text', ...integrity, text: data.subarray(0, maxTextBytes).toString('utf8'), truncated: data.length > maxTextBytes };
        }
        if (!mime || !mediaMatches(data, mime)) throw new Error('MATERIAL_PREVIEW_UNSUPPORTED');
        return { kind: kind === 'video' ? 'video' : 'image', ...integrity, mime, dataUrl: `data:${mime};base64,${data.toString('base64')}` };
      } finally { await opened.handle.close(); }
    },
    async reveal(id: unknown): Promise<void> {
      const entry = await lookup(id);
      const file = await openEntry(entry);
      try { options.reveal(file.path); }
      finally { await file.handle.close(); }
    },
    async exportMember(id: unknown): Promise<boolean> {
      const entry = await lookup(id);
      if (!entry.member) throw new Error('INVALID_PARAMS');
      if (entry.size > maxExportBytes) throw new Error('MATERIAL_TOO_LARGE');
      const destination = await options.selectExportPath(basename(entry.member));
      if (!destination) return false;
      const file = await openEntry(entry);
      let temporary: string | undefined;
      try {
        const parent = await realpath(dirname(resolve(destination)));
        const target = join(parent, basename(destination));
        if (target === file.path) throw new Error('INVALID_PARAMS');
        temporary = await mkdtemp(join(parent, '.astra-material-'));
        const part = join(temporary, 'content');
        const { child, done } = zipReader(file.handle, entry.member, maxExportBytes, 'export');
        const writing = pipeline(child.stdout!, createWriteStream(part, { flags: 'wx', mode: 0o600 }));
        try { await Promise.all([done, writing]); }
        catch (error) {
          child.kill('SIGKILL');
          await Promise.allSettled([done, writing]);
          throw error;
        }
        // An export must never overwrite source art or an existing destination.
        // Same-directory hardlink is atomic no-clobber, including a late-created path.
        try { await link(part, target); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('MATERIAL_TARGET_EXISTS');
          throw error;
        }
        return true;
      } finally {
        await file.handle.close();
        if (temporary) await rm(temporary, { recursive: true, force: true });
      }
    },
  };
}
