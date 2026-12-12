import { ParamsError } from '@/modules/common/errors/errors';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v4 } from 'uuid';
import { StorageDriver } from '../drivers/storage-driver';
import { type FileOwner, finalKey, ownerPrefix, uploadKey } from '../utils/file-path.util';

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

  signUpload({ owner, fileId }: FileLocation, expiresIn: number) {
    return this.driver.signUpload(uploadKey(owner, fileId), expiresIn);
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

  listFiles(owner: FileOwner, temporary = false) {
    return this.driver.list(ownerPrefix(owner, temporary));
  }

  async deleteProjectFiles(projectId: string) {
    const owner = { type: 'project', id: projectId } as const;
    await this.driver.deleteFolder(ownerPrefix(owner, true));
    await this.driver.deleteFolder(ownerPrefix(owner));
  }
}
