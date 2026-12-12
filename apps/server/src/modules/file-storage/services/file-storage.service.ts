import type { Config } from '@/modules/common/types/config.type';
import { isLegacyKey, legacyStorage, looksLikeLegacyKey } from '../utils/legacy-path.util';
import {
  FileStorageUnavailableError,
  ParamsError,
  UploadUnavailableError,
} from '@/modules/common/errors/errors';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v4 } from 'uuid';
import { StorageDriver } from '../drivers/storage-driver';
import {
  type FileOwner,
  filePrefix,
  finalKey,
  ownerPrefix,
  uploadKey,
} from '../utils/file-path.util';

export type FileLocation = { owner: FileOwner; fileId: string };

@Injectable()
export class FileStorageService {
  constructor(
    private readonly driver: StorageDriver,
    private readonly config: ConfigService,
  ) {}

  // Retain the original URL layout during the dashboard rollout.
  async signLegacyUpload(fileName: string) {
    if (
      !fileName ||
      fileName === '.' ||
      fileName === '..' ||
      fileName.includes('/') ||
      fileName.includes('\\')
    ) {
      throw new ParamsError();
    }
    const uuid = v4();
    const signedUrl = await this.driver.signUpload(`${uuid}/${fileName}`, 3600);
    const domain = this.config.get<string>('aws.s3.domain');
    return { signedUrl, cdnUrl: `${domain}/${uuid}/${encodeURIComponent(fileName)}` };
  }

  get managedUploadsEnabled() {
    return this.config.get<boolean>('aws.s3.managedUploadsEnabled') === true;
  }

  publicUrl(path: string) {
    const domain = this.config.get<string>('aws.s3.domain');
    if (!this.managedUploadsEnabled || !domain || !URL.canParse(domain)) {
      throw new FileStorageUnavailableError();
    }
    const url = new URL(domain);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new FileStorageUnavailableError();
    }
    return `${domain.replace(/\/+$/, '')}/${path}`;
  }

  signUpload({ owner, fileId }: FileLocation, expiresIn: number, size: number) {
    return this.driver.signUpload(uploadKey(owner, fileId), expiresIn, size);
  }

  getUploadMetadata({ owner, fileId }: FileLocation) {
    return this.driver.stat(uploadKey(owner, fileId));
  }

  readUpload({ owner, fileId }: FileLocation, etag: string, maxBytes: number) {
    return this.driver.read(uploadKey(owner, fileId), etag, maxBytes);
  }

  async promoteUpload(
    { owner, fileId }: FileLocation,
    leaf: string,
    etag: string,
    mimeType: string,
  ) {
    const path = finalKey(owner, fileId, leaf);
    await this.driver.copy(uploadKey(owner, fileId), path, etag, mimeType);
    return path;
  }

  deleteUpload({ owner, fileId }: FileLocation) {
    return this.driver.deleteFile(uploadKey(owner, fileId));
  }

  // An interrupted completion may have copied the final object before rolling back.
  async deletePendingUpload({ owner, fileId }: FileLocation) {
    await this.driver.deleteFolder(filePrefix(owner, fileId, true));
    await this.driver.deleteFolder(filePrefix(owner, fileId));
  }

  listFiles(owner: FileOwner, temporary = false) {
    return this.driver.list(ownerPrefix(owner, temporary));
  }

  get legacyStorage() {
    const s3 = this.config.get<Config['aws']['s3']>('aws.s3');
    // A configured bucket without its public origin cannot be reconciled.
    return s3?.domain || s3?.bucket ? legacyStorage(s3) : undefined;
  }

  async *listLegacyFiles() {
    for await (const keys of this.driver.list('')) yield keys.filter(looksLikeLegacyKey);
  }

  async legacyMetadata(key: string) {
    if (!isLegacyKey(key)) throw new ParamsError();
    try {
      return await this.driver.stat(key);
    } catch (error) {
      if (error instanceof UploadUnavailableError) return null;
      throw error;
    }
  }

  async deleteLegacyFile(key: string, etag: string) {
    if (!isLegacyKey(key)) throw new ParamsError();
    await this.driver.deleteLegacyFile(key, etag);
  }

  async deleteProjectFiles(projectId: string) {
    const owner = { type: 'project', id: projectId } as const;
    await this.driver.deleteFolder(ownerPrefix(owner, true));
    await this.driver.deleteFolder(ownerPrefix(owner));
  }
}
