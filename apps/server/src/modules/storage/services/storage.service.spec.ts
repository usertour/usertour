import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { S3Client } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

import { StorageUnavailableError } from '@/modules/common/errors/errors';
import type { Config } from '@/modules/common/types/config.type';

import { StorageService } from './storage.service';

const S3 = {
  region: 'us-east-1',
  endpoint: '',
  accessKeyId: 'key',
  secretAccessKey: 'secret',
  bucket: 'assets',
  forcePathStyle: false,
  presignedUrlBase: '',
};

const serviceWith = (storage: Partial<Config['storage']>) =>
  new StorageService({
    get: () => ({
      type: 'local',
      typeForced: false,
      publicUrl: '',
      legacyBackfill: 'auto',
      legacyPublicUrls: [],
      localPath: '',
      s3: S3,
      ...storage,
    }),
  } as unknown as ConfigService);

describe('StorageService', () => {
  let base: string;
  let error: jest.SpyInstance;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'usertour-storage-service-'));
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  });

  it('uses the local directory when nothing else is configured', async () => {
    const service = serviceWith({ localPath: join(base, 'files') });
    await service.onModuleInit();

    expect(service.isEnabled()).toBe(true);
    expect(service.type).toBe('local');
    await service.write('projects/p1/f1.png', Buffer.from('x'), { contentType: 'image/png' });
    expect(await service.head('projects/p1/f1.png')).toEqual({ size: 1 });
    await service.deleteMany(['projects/p1/f1.png']);
    expect(await service.head('projects/p1/f1.png')).toBeNull();
  });

  it('disables uploads when the local directory is not writable', async () => {
    const file = join(base, 'not-a-directory');
    await writeFile(file, '');
    const service = serviceWith({ localPath: file });
    await service.onModuleInit();

    expect(service.isEnabled()).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('STORAGE_LOCAL_PATH'));
    await expect(service.head('projects/p1/f1.png')).rejects.toThrow(StorageUnavailableError);
  });

  it('starts S3 when its settings are complete and destroys its client on shutdown', async () => {
    const destroy = jest.spyOn(S3Client.prototype, 'destroy');
    const service = serviceWith({ type: 's3', publicUrl: 'https://assets.example.com' });
    await service.onModuleInit();

    expect(service.isEnabled()).toBe(true);
    expect(error).not.toHaveBeenCalled();

    service.onApplicationShutdown();
    service.onApplicationShutdown();

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(service.isEnabled()).toBe(true);
  });

  it('disables uploads when an S3 setup chosen from leftover settings is incomplete', async () => {
    const service = serviceWith({ type: 's3', publicUrl: '' });
    await service.onModuleInit();

    expect(service.isEnabled()).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('STORAGE_PUBLIC_URL is not set'));
    await expect(service.deletePrefix('projects/p1/')).rejects.toThrow(StorageUnavailableError);
  });

  it('fails the boot when a driver forced with STORAGE_TYPE is misconfigured', async () => {
    const service = serviceWith({ type: 's3', typeForced: true, publicUrl: '' });

    await expect(service.onModuleInit()).rejects.toThrow(/STORAGE_PUBLIC_URL is not set/);
  });

  describe('publicUrl', () => {
    it('serves local files from this server by default', () => {
      expect(serviceWith({}).publicUrl('projects/p1/f1.png', 'https://app.example.com')).toBe(
        'https://app.example.com/api/files/projects/p1/f1.png',
      );
    });

    it('uses STORAGE_PUBLIC_URL when set', () => {
      expect(
        serviceWith({ publicUrl: 'https://cdn.example.com' }).publicUrl(
          'projects/p1/f1.png',
          'https://app.example.com',
        ),
      ).toBe('https://cdn.example.com/projects/p1/f1.png');
    });
  });
});
