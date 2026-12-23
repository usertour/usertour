import type { Readable } from 'node:stream';

import type { ByteRange } from './byte-range.type';
import type { ConditionalCopyResult } from './conditional-copy-result.type';
import type { StoredObject } from './stored-object.type';
import type { StoredObjectInfo } from './stored-object-info.type';
import type { StoredObjectStream } from './stored-object-stream.type';
import type { UploadUrlOptions } from './upload-url-options.type';
import type { WriteObjectOptions } from './write-object-options.type';

/**
 * One storage backend. Keys are bucket-relative paths such as
 * `projects/{projectId}/{fileId}.png`; every method validates them first.
 * Missing objects are not errors: reads return null, deletes succeed.
 */
export interface StorageDriver {
  /** Object metadata, or null when there is no such object. */
  head(key: string): Promise<StoredObjectInfo | null>;

  /**
   * Reads a whole object, or the inclusive byte `range` of it (a range that
   * starts past the end reads as empty). `size` is always the whole object's.
   */
  read(key: string, range?: ByteRange): Promise<StoredObject | null>;

  /** Streams a whole object, or null when there is no such object. */
  stream(key: string): Promise<StoredObjectStream | null>;

  /**
   * Writes an object. With `contentLength` set, a stream of any other length
   * fails and leaves no object behind.
   */
  write(key: string, body: Buffer | Readable, options: WriteObjectOptions): Promise<void>;

  /**
   * Copies `sourceKey` to `targetKey` only while the source still has `etag`,
   * replacing the metadata with `options`. Never copies unconditionally: a
   * backend without conditional copies answers `unsupported`.
   */
  copyIfMatch(
    sourceKey: string,
    targetKey: string,
    etag: string,
    options: WriteObjectOptions,
  ): Promise<ConditionalCopyResult>;

  delete(key: string): Promise<void>;

  /**
   * Deletes every object in `keys` (missing ones are not errors). Validates
   * every key before deleting anything.
   */
  deleteMany(keys: string[]): Promise<void>;

  /** Deletes every object whose key starts with `prefix`; returns how many it deleted. */
  deletePrefix(prefix: string): Promise<number>;

  /**
   * Deletes the objects directly under the directory `prefix` (ending in `/`)
   * last written before `before`, along with writes abandoned there; returns
   * how many objects it deleted. One that can't be deleted doesn't stop the
   * rest: it fails the call only once all others are done. An invalid `before`
   * fails the call before anything is deleted. Only for backends that can't
   * expire objects themselves: on S3 a bucket lifecycle rule does this
   * (ADR 0024).
   */
  deleteOlderThan?(prefix: string, before: Date): Promise<number>;

  /**
   * A URL the browser PUTs the object to directly, or null when the backend
   * has none (the local driver: the server receives those uploads itself).
   */
  createUploadUrl(key: string, options: UploadUrlOptions): Promise<string | null>;

  /**
   * Releases resources held by the driver (e.g. HTTP connection pools) on
   * shutdown. Safe to call more than once.
   */
  close?(): void;
}
