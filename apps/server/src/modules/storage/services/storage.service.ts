import type { Readable } from 'node:stream';

import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { StorageUnavailableError } from '@/modules/common/errors/errors';
import type { Config } from '@/modules/common/types/config.type';

import { LOCAL_FILES_ROUTE } from '../constants/local-files-route.constant';
import { LocalStorageDriver } from '../drivers/local.driver';
import { S3StorageDriver } from '../drivers/s3.driver';
import type { ByteRange } from '../types/byte-range.type';
import type { ConditionalCopyResult } from '../types/conditional-copy-result.type';
import type { StorageDriver } from '../types/storage-driver.type';
import type { StoredObject } from '../types/stored-object.type';
import type { StoredObjectInfo } from '../types/stored-object-info.type';
import type { StoredObjectStream } from '../types/stored-object-stream.type';
import type { UploadUrlOptions } from '../types/upload-url-options.type';
import type { WriteObjectOptions } from '../types/write-object-options.type';
import { storageConfigProblems } from '../utils/storage-config-problems.util';

/**
 * The one place file storage is configured and reached. Picks the driver from
 * `storage.*` config at boot: S3 (any S3-compatible service) or the local
 * disk. Incomplete settings for a driver forced with STORAGE_TYPE fail the
 * boot; any other problem (incomplete settings without STORAGE_TYPE, an
 * unwritable local path) only disables uploads (`isEnabled()` is false and
 * every operation throws StorageUnavailableError), with the reason logged.
 */
@Injectable()
export class StorageService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(StorageService.name);
  private readonly config: Config['storage'];
  private driver: StorageDriver | null = null;

  constructor(configService: ConfigService) {
    this.config = configService.get<Config['storage']>('storage') as Config['storage'];
  }

  async onModuleInit(): Promise<void> {
    const { type, typeForced } = this.config;
    const problems = storageConfigProblems(this.config);
    if (problems.length > 0) {
      const reason = `File storage (${type}) is misconfigured: ${problems.join('; ')}.`;
      if (typeForced) {
        throw new Error(`${reason} Fix the settings, or unset STORAGE_TYPE.`);
      }
      this.logger.error(`${reason} File uploads are disabled.`);
      return;
    }

    if (type === 's3') {
      this.driver = new S3StorageDriver(this.config.s3);
      this.logger.log(`File storage: S3 bucket "${this.config.s3.bucket}"`);
      return;
    }
    try {
      this.driver = await LocalStorageDriver.open(this.config.localPath);
      this.logger.log(`File storage: local directory ${this.config.localPath}`);
    } catch (error) {
      this.logger.error(
        `File storage (local) can't write to ${this.config.localPath}: ${(error as Error).message}. File uploads are disabled. Set STORAGE_LOCAL_PATH to a writable directory (a mounted volume), or configure S3.`,
      );
    }
  }

  // Close after the HTTP server has stopped accepting and serving requests,
  // not in onModuleDestroy while in-flight uploads and reads still need it.
  // Keep `driver` intact so a local driver (which holds no sockets) doesn't
  // disrupt queue jobs draining in the same shutdown phase.
  onApplicationShutdown(): void {
    this.driver?.close?.();
  }

  get type(): Config['storage']['type'] {
    return this.config.type;
  }

  isEnabled(): boolean {
    return this.driver !== null;
  }

  /**
   * The public URL of a stored object. STORAGE_PUBLIC_URL when set (required
   * for S3); otherwise local files are served by this server, under
   * `apiOrigin` — the resolved API origin (resolve-origin.util).
   */
  publicUrl(key: string, apiOrigin: string): string {
    const base = this.config.publicUrl || `${apiOrigin}/${LOCAL_FILES_ROUTE}`;
    return `${base}/${key}`;
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    return this.requireDriver().head(key);
  }

  async read(key: string, range?: ByteRange): Promise<StoredObject | null> {
    return this.requireDriver().read(key, range);
  }

  async stream(key: string): Promise<StoredObjectStream | null> {
    return this.requireDriver().stream(key);
  }

  async write(key: string, body: Buffer | Readable, options: WriteObjectOptions): Promise<void> {
    return this.requireDriver().write(key, body, options);
  }

  async copyIfMatch(
    sourceKey: string,
    targetKey: string,
    etag: string,
    options: WriteObjectOptions,
  ): Promise<ConditionalCopyResult> {
    return this.requireDriver().copyIfMatch(sourceKey, targetKey, etag, options);
  }

  async delete(key: string): Promise<void> {
    return this.requireDriver().delete(key);
  }

  async deleteMany(keys: string[]): Promise<void> {
    return this.requireDriver().deleteMany(keys);
  }

  async deletePrefix(prefix: string): Promise<number> {
    return this.requireDriver().deletePrefix(prefix);
  }

  /** StorageDriver.deleteOlderThan; 0 on a backend that expires objects itself. */
  async deleteOlderThan(prefix: string, before: Date): Promise<number> {
    const driver = this.requireDriver();
    return driver.deleteOlderThan ? driver.deleteOlderThan(prefix, before) : 0;
  }

  async createUploadUrl(key: string, options: UploadUrlOptions): Promise<string | null> {
    return this.requireDriver().createUploadUrl(key, options);
  }

  private requireDriver(): StorageDriver {
    if (!this.driver) {
      throw new StorageUnavailableError();
    }
    return this.driver;
  }
}
