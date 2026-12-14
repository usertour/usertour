import { randomUUID } from 'node:crypto';
import { constants, type Dirent } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import type { ByteRange } from '../types/byte-range.type';
import type { ConditionalCopyResult } from '../types/conditional-copy-result.type';
import type { StorageDriver } from '../types/storage-driver.type';
import type { StoredObject } from '../types/stored-object.type';
import type { StoredObjectInfo } from '../types/stored-object-info.type';
import type { StoredObjectStream } from '../types/stored-object-stream.type';
import type { WriteObjectOptions } from '../types/write-object-options.type';
import { assertStorageKey, assertStoragePrefix } from '../utils/storage-key.util';

const isErrorCode = (error: unknown, ...codes: string[]) =>
  codes.includes((error as NodeJS.ErrnoException)?.code ?? '');

/** Writes go to `.{name}.{uuid}.tmp` beside the target, then are renamed into place. */
const TEMP_SUFFIX = '.tmp';
const DELETE_CONCURRENCY = 10;
const isHidden = (name: string) => name.startsWith('.');

/** Fails a stream as soon as it passes `limit` bytes, so an oversized upload never fills the disk. */
const byteLimit = (limit: number, key: string) => {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > limit) {
        callback(new Error(`Refusing to write ${key}: more than ${limit} bytes`));
        return;
      }
      callback(null, chunk);
    },
    flush(callback) {
      callback(
        seen === limit ? null : new Error(`Refusing to write ${key}: ${seen} of ${limit} bytes`),
      );
    },
  });
};

/**
 * Stores objects as files under one root directory. Every key is resolved
 * through the real path of its directory, so neither `..` nor a symlink can
 * reach outside the root, and files are opened with O_NOFOLLOW. Names that
 * start with a dot are reserved for in-flight writes: a write goes to a
 * hidden temp file and is renamed into place, so a reader never sees half a
 * file. A crash mid-write leaves that temp file behind, so prefix deletes
 * take the partial writes of what they delete, and deleteOlderThan sweeps them.
 *
 * Metadata is not stored: the route that serves local files derives the
 * headers from the key. The local driver never copies conditionally either —
 * it has no ETags — so the files module re-writes verified bytes instead.
 */
export class LocalStorageDriver implements StorageDriver {
  private constructor(private readonly root: string) {}

  /** Creates the root directory if needed and proves it writable. */
  static async open(path: string): Promise<LocalStorageDriver> {
    await mkdir(path, { recursive: true });
    const root = await realpath(path);
    const probe = join(root, `.write-check-${randomUUID()}`);
    await writeFile(probe, '');
    await rm(probe, { force: true });
    return new LocalStorageDriver(root);
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    const handle = await this.openFile(key);
    if (!handle) {
      return null;
    }
    try {
      return { size: (await handle.stat()).size };
    } finally {
      await handle.close();
    }
  }

  async read(key: string, range?: ByteRange): Promise<StoredObject | null> {
    const handle = await this.openFile(key);
    if (!handle) {
      return null;
    }
    try {
      const { size } = await handle.stat();
      if (!range) {
        return { body: await handle.readFile(), size };
      }
      const length = Math.max(0, Math.min(range.end, size - 1) - range.start + 1);
      const body = Buffer.alloc(length);
      const { bytesRead } = await handle.read(body, 0, length, range.start);
      return { body: body.subarray(0, bytesRead), size };
    } finally {
      await handle.close();
    }
  }

  async stream(key: string): Promise<StoredObjectStream | null> {
    const handle = await this.openFile(key);
    if (!handle) {
      return null;
    }
    try {
      const { size } = await handle.stat();
      // The stream owns the handle from here and closes it when done.
      return { body: handle.createReadStream(), size };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  async write(key: string, body: Buffer | Readable, options: WriteObjectOptions): Promise<void> {
    const target = await this.resolve(key, { createParent: true });
    const temp = join(dirname(target), `.${basename(target)}.${randomUUID()}${TEMP_SUFFIX}`);
    try {
      if (Buffer.isBuffer(body)) {
        if (options.contentLength !== undefined && body.length !== options.contentLength) {
          throw new Error(
            `Refusing to write ${key}: ${body.length} bytes, expected ${options.contentLength}`,
          );
        }
        await writeFile(temp, body, { flag: 'wx' });
      } else {
        const file = await open(temp, 'wx');
        const sink = file.createWriteStream();
        await (options.contentLength === undefined
          ? pipeline(body, sink)
          : pipeline(body, byteLimit(options.contentLength, key), sink));
      }
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  async copyIfMatch(): Promise<ConditionalCopyResult> {
    return 'unsupported';
  }

  async delete(key: string): Promise<void> {
    const target = await this.resolve(key);
    if (target) {
      await rm(target, { force: true });
    }
  }

  async deleteMany(keys: string[]): Promise<void> {
    const unique = [...new Set(keys)];
    const targets: string[] = [];
    for (const key of unique) {
      const target = await this.resolve(key);
      if (target) {
        targets.push(target);
      }
    }
    for (let i = 0; i < targets.length; i += DELETE_CONCURRENCY) {
      await Promise.all(
        targets.slice(i, i + DELETE_CONCURRENCY).map((target) => rm(target, { force: true })),
      );
    }
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertStoragePrefix(prefix);
    const segments = prefix.split('/');
    // `a/b/` deletes the directory a/b; `a/b/c` deletes the entries of a/b named c*.
    const namePrefix = segments.pop() ?? '';
    if (namePrefix.startsWith('.')) {
      throw new Error(
        `Invalid storage prefix ${JSON.stringify(prefix)}: hidden names are reserved`,
      );
    }
    const directory = await this.resolveDirectory(segments);
    if (!directory) {
      return 0;
    }
    let deleted = 0;
    for (const entry of await this.list(directory)) {
      // A whole directory goes with everything in it; otherwise the entries
      // named c*, and the partial writes of them (`.c*.tmp`), which a crash
      // mid-write leaves behind.
      const matches =
        namePrefix === '' ||
        entry.name.startsWith(namePrefix) ||
        (entry.name.startsWith(`.${namePrefix}`) && entry.name.endsWith(TEMP_SUFFIX));
      if (!matches) {
        continue;
      }
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        deleted += await this.countFiles(path);
      } else if (!isHidden(entry.name)) {
        deleted += 1;
      }
      await rm(path, { recursive: true, force: true });
    }
    // A whole-directory prefix leaves no directory behind (a purged project's
    // folder). A write in flight there fails, as its temp file is gone; only
    // one that starts meanwhile can keep the directory.
    if (namePrefix === '') {
      await rmdir(directory).catch((error) => {
        if (!isErrorCode(error, 'ENOENT', 'ENOTEMPTY', 'EEXIST')) {
          throw error;
        }
      });
    }
    return deleted;
  }

  async deleteOlderThan(prefix: string, before: Date): Promise<number> {
    assertStoragePrefix(prefix);
    if (!prefix.endsWith('/')) {
      throw new Error(`Invalid storage prefix ${JSON.stringify(prefix)}: not a directory`);
    }
    // An Invalid Date compares false against every time, which would make
    // every file look old enough to delete.
    if (!Number.isFinite(before.getTime())) {
      throw new Error('Invalid expiration cutoff');
    }
    const directory = await this.resolveDirectory(prefix.slice(0, -1).split('/'));
    if (!directory) {
      return 0;
    }
    let deleted = 0;
    const failures: unknown[] = [];
    for (const entry of await this.list(directory)) {
      if (!entry.isFile()) {
        continue;
      }
      try {
        if (await this.deleteIfOlder(join(directory, entry.name), before)) {
          deleted += isHidden(entry.name) ? 0 : 1;
        }
      } catch (error) {
        // Carry on: entries list in a stable order, so a file that keeps
        // failing would otherwise hold back every file after it, every run.
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new Error(
        `Deleted ${deleted} stale files under ${prefix}, but ${failures.length} couldn't be deleted, the first: ${failures[0]}`,
      );
    }
    return deleted;
  }

  async createUploadUrl(): Promise<null> {
    return null;
  }

  /** Opens a stored file for reading; null when there is no such file. */
  private async openFile(key: string) {
    const path = await this.resolve(key);
    if (!path) {
      return null;
    }
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if (isErrorCode(error, 'ENOENT', 'ENOTDIR', 'EISDIR')) {
        return null;
      }
      throw error;
    }
    if (!(await handle.stat()).isFile()) {
      await handle.close();
      return null;
    }
    return handle;
  }

  /**
   * The absolute path of `key`, through the real path of its directory.
   * Null when that directory doesn't exist (so neither does the file),
   * unless `createParent` creates it.
   */
  private async resolve(key: string, { createParent = false } = {}): Promise<string | null> {
    assertStorageKey(key);
    const segments = key.split('/');
    const name = segments.pop() as string;
    if (name.startsWith('.')) {
      throw new Error(`Invalid storage key ${JSON.stringify(key)}: hidden names are reserved`);
    }
    const directory = createParent
      ? await this.ensureDirectory(segments)
      : await this.resolveDirectory(segments);
    return directory && join(directory, name);
  }

  private async resolveDirectory(segments: string[]): Promise<string | null> {
    this.assertVisible(segments);
    let directory: string;
    try {
      directory = await realpath(join(this.root, ...segments));
    } catch (error) {
      if (isErrorCode(error, 'ENOENT', 'ENOTDIR')) {
        return null;
      }
      throw error;
    }
    this.assertInsideRoot(directory, segments);
    return directory;
  }

  /** Creates the directory one level at a time, checking each level before descending into it. */
  private async ensureDirectory(segments: string[]): Promise<string> {
    this.assertVisible(segments);
    let directory = this.root;
    for (const segment of segments) {
      const next = join(directory, segment);
      try {
        await mkdir(next);
      } catch (error) {
        if (!isErrorCode(error, 'EEXIST')) {
          throw error;
        }
      }
      directory = await realpath(next);
      this.assertInsideRoot(directory, segments);
    }
    return directory;
  }

  private assertVisible(segments: string[]) {
    if (segments.some((segment) => segment.startsWith('.'))) {
      throw new Error(
        `Invalid storage path ${JSON.stringify(segments.join('/'))}: hidden names are reserved`,
      );
    }
  }

  private assertInsideRoot(directory: string, segments: string[]) {
    if (directory !== this.root && !directory.startsWith(this.root + sep)) {
      throw new Error(`Storage path ${segments.join('/')} resolves outside the storage root`);
    }
  }

  /** Deletes a file last written before `before`; false when it is newer, or gone. */
  private async deleteIfOlder(path: string, before: Date): Promise<boolean> {
    let modified: number;
    try {
      modified = (await lstat(path)).mtimeMs;
    } catch (error) {
      if (isErrorCode(error, 'ENOENT')) {
        return false;
      }
      throw error;
    }
    if (modified >= before.getTime()) {
      return false;
    }
    await rm(path, { force: true });
    return true;
  }

  /** The entries of a directory; none when it is gone. */
  private async list(directory: string): Promise<Dirent[]> {
    try {
      return await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isErrorCode(error, 'ENOENT', 'ENOTDIR')) {
        return [];
      }
      throw error;
    }
  }

  /** The objects under a directory; partial writes aren't objects. */
  private async countFiles(directory: string): Promise<number> {
    let count = 0;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        count += await this.countFiles(join(directory, entry.name));
      } else if (!isHidden(entry.name)) {
        count += 1;
      }
    }
    return count;
  }
}
