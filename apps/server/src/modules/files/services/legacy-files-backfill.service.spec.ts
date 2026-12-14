import { StorageUnavailableError } from '@/modules/common/errors/errors';
import { mergeLegacyBackfillScope } from '@/modules/storage/utils/legacy-backfill-scope.util';

import type { LegacyFileUses } from '../types/legacy-file-uses.type';
import { LegacyFilesBackfillService } from './legacy-files-backfill.service';

describe('LegacyFilesBackfillService', () => {
  const SHARED = '5d9975de-f095-40ee-a6f9-8da3c3c38515/shared.png';
  const OWN = '6e0a86ef-0106-41ff-b7fa-9eb4d4d49626/own.pdf';
  const GONE = '7f1b97f0-1217-4200-88fb-afc5e5e5a737/gone.png';

  let mode: string;
  let storageType: 's3' | 'local';
  let bucket: string;
  let endpoint: string;
  let legacyPublicUrls: string[];
  let backfilledAt: Date | null;
  let backfilledScope: string | null;
  let storageEnabled: boolean;
  let uses: LegacyFileUses;
  let prisma: { instanceSetting: { findUnique: jest.Mock; upsert: jest.Mock } };
  let legacyFiles: { findUses: jest.Mock; inspect: jest.Mock; register: jest.Mock };
  let queue: { add: jest.Mock };
  let service: LegacyFilesBackfillService;

  const storageConfig = () => ({
    type: storageType,
    typeForced: false,
    publicUrl: legacyPublicUrls[0] ?? '',
    legacyBackfill: mode,
    legacyPublicUrls,
    localPath: '.local-storage',
    s3: {
      region: 'us-east-1',
      endpoint,
      accessKeyId: 'k',
      secretAccessKey: 's',
      bucket,
      forcePathStyle: false,
      presignedUrlBase: '',
    },
  });

  beforeEach(() => {
    mode = 'auto';
    storageType = 's3';
    bucket = 'assets';
    endpoint = '';
    legacyPublicUrls = ['https://assets.example.com'];
    backfilledAt = null;
    backfilledScope = null;
    storageEnabled = true;
    uses = new Map([
      [SHARED, new Set(['p1', 'p2'])],
      [OWN, new Set(['p1'])],
      [GONE, new Set(['p3'])],
    ]);
    prisma = {
      instanceSetting: {
        findUnique: jest.fn(async () => ({
          legacyFilesBackfilledAt: backfilledAt,
          legacyFilesBackfilledScope: backfilledScope,
        })),
        upsert: jest.fn(async ({ update }: { update: Record<string, unknown> }) => {
          backfilledAt = (update.legacyFilesBackfilledAt as Date) ?? backfilledAt;
          backfilledScope = (update.legacyFilesBackfilledScope as string) ?? backfilledScope;
        }),
      },
    };
    legacyFiles = {
      findUses: jest.fn(async () => uses),
      inspect: jest.fn(
        async () =>
          new Map([
            [SHARED, { size: 10, contentType: 'image/png' }],
            [OWN, { size: 5, contentType: 'application/pdf' }],
            [GONE, null],
          ]),
      ),
      register: jest.fn(async () => 3),
    };
    queue = { add: jest.fn() };
    service = new LegacyFilesBackfillService(
      prisma as any,
      {
        get: (key: string) => {
          if (key === 'storage') {
            return storageConfig();
          }
          if (key === 'storage.legacyPublicUrls') {
            return legacyPublicUrls;
          }
          return mode;
        },
      } as any,
      {
        get type() {
          return storageType;
        },
        isEnabled: () => storageEnabled,
      } as any,
      legacyFiles as any,
      queue as any,
    );
  });

  it('registers what it finds and records the completed scope', async () => {
    await service.run();

    expect(legacyFiles.register).toHaveBeenCalledWith(uses, expect.any(Map));
    expect(prisma.instanceSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: 'instance' },
        update: {
          legacyFilesBackfilledAt: expect.any(Date),
          legacyFilesBackfilledScope: mergeLegacyBackfillScope(null, storageConfig()),
        },
      }),
    );
  });

  it('only reports in report mode', async () => {
    mode = 'report';
    const report = await service.backfill('report');
    await service.run();

    expect(report).toEqual({
      projects: 2,
      keys: 2,
      references: 3,
      bytes: 15,
      sharedKeys: [{ key: SHARED, projects: 2 }],
      missingKeys: [GONE],
      nonImageKeys: [OWN],
      registered: 0,
    });
    expect(legacyFiles.register).not.toHaveBeenCalled();
    expect(prisma.instanceSetting.upsert).not.toHaveBeenCalled();
  });

  it('counts an upload as missing only when no key found for its URL exists', async () => {
    const folder = '8a2ca801-2328-4311-99b0-c0f6f6f6b848';
    uses = new Map([
      [`${folder}/my`, new Set(['p1'])],
      [`${folder}/my photo.png`, new Set(['p1'])],
      [`${GONE}?v=1`, new Set(['p3'])],
      [GONE, new Set(['p3'])],
    ]);
    legacyFiles.inspect.mockResolvedValue(
      new Map([
        [`${folder}/my`, null],
        [`${folder}/my photo.png`, { size: 10, contentType: 'image/png' }],
        [`${GONE}?v=1`, null],
        [GONE, null],
      ]),
    );

    const report = await service.backfill('report');

    expect(report).toEqual(expect.objectContaining({ keys: 1, missingKeys: [`${GONE}?v=1`] }));
  });

  it('does nothing once the current S3 scope is complete, or when off', async () => {
    backfilledAt = new Date();
    backfilledScope = mergeLegacyBackfillScope(null, storageConfig());
    await service.run();
    mode = 'off';
    backfilledAt = null;
    backfilledScope = null;
    await service.run();

    expect(legacyFiles.findUses).not.toHaveBeenCalled();
    expect(prisma.instanceSetting.upsert).not.toHaveBeenCalled();
  });

  it('re-runs when a legacy public URL is added later, merging both into the scope', async () => {
    await service.run();
    expect(legacyFiles.register).toHaveBeenCalledTimes(1);

    // Adding the previous AWS_S3_DOMAIN invalidates completion and re-runs backfill.
    legacyPublicUrls = ['https://assets.example.com', 'https://old-cdn.example.com'];
    await service.onModuleInit();
    expect(queue.add).toHaveBeenCalledTimes(1);

    await service.run();
    expect(legacyFiles.register).toHaveBeenCalledTimes(2);
    expect(JSON.parse(backfilledScope!)).toEqual({
      endpoint: '',
      bucket: 'assets',
      urls: ['https://assets.example.com', 'https://old-cdn.example.com'],
    });
  });

  it('skips local storage without stamping completion, so switching to S3 later runs backfill', async () => {
    storageType = 'local';
    legacyPublicUrls = [];
    await service.onModuleInit();
    await service.run();

    expect(queue.add).not.toHaveBeenCalled();
    expect(prisma.instanceSetting.upsert).not.toHaveBeenCalled();
    expect(backfilledAt).toBeNull();

    // Switching to S3 now schedules and runs the backfill.
    storageType = 's3';
    legacyPublicUrls = ['https://assets.example.com'];
    await service.onModuleInit();
    expect(queue.add).toHaveBeenCalledTimes(1);
    await service.run();
    expect(legacyFiles.register).toHaveBeenCalledTimes(1);
    expect(backfilledScope).not.toBeNull();
  });

  it('fails without storage when S3 is selected, even if findUses finds nothing', async () => {
    storageEnabled = false;
    uses = new Map();
    await expect(service.run()).rejects.toBeInstanceOf(StorageUnavailableError);
    expect(legacyFiles.findUses).not.toHaveBeenCalled();
    expect(prisma.instanceSetting.upsert).not.toHaveBeenCalled();
  });

  it('fails on S3 when no public URL is configured, so backfill waits until fixed', async () => {
    legacyPublicUrls = [];
    uses = new Map();
    await expect(service.run()).rejects.toBeInstanceOf(StorageUnavailableError);
    expect(legacyFiles.findUses).not.toHaveBeenCalled();
    expect(prisma.instanceSetting.upsert).not.toHaveBeenCalled();
  });

  it('queues one job at boot until the current S3 scope is complete', async () => {
    await service.onModuleInit();
    expect(queue.add).toHaveBeenCalledWith(
      'backfill-legacy-files',
      {},
      expect.objectContaining({ jobId: 'backfill-legacy-files' }),
    );

    queue.add.mockClear();
    backfilledAt = new Date();
    backfilledScope = mergeLegacyBackfillScope(null, storageConfig());
    await service.onModuleInit();
    mode = 'off';
    backfilledAt = null;
    backfilledScope = null;
    await service.onModuleInit();
    expect(queue.add).not.toHaveBeenCalled();
  });
});
