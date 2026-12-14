import { ENVIRONMENT_DELETING } from '@/modules/environments/constants/environment-deleting.constant';
import { mergeLegacyBackfillScope } from '@/modules/storage/utils/legacy-backfill-scope.util';

import { PROJECT_PURGING } from '../constants/project-purging.constant';

import { ProjectPurgeService } from './project-purge.service';

type Handler = (args: any) => unknown;

const DEFAULT_S3_STORAGE = {
  type: 's3' as const,
  typeForced: false,
  publicUrl: 'https://assets.example.com',
  legacyBackfill: 'auto' as const,
  legacyPublicUrls: ['https://assets.example.com'],
  localPath: '.local-storage',
  s3: {
    region: 'us-east-1',
    endpoint: '',
    accessKeyId: 'k',
    secretAccessKey: 's',
    bucket: 'assets',
    forcePathStyle: false,
    presignedUrlBase: '',
  },
};

const DEFAULT_SCOPE = mergeLegacyBackfillScope(null, DEFAULT_S3_STORAGE);

/**
 * A Prisma stand-in that answers every model call: findMany → [], anything
 * else → { count: 0 }, unless a handler is registered for `model.op`. Records
 * the call order so the test can check what runs last.
 */
const createPrisma = (overrides: Record<string, Handler> = {}) => {
  const calls: { op: string; args: any }[] = [];
  const handlers: Record<string, Handler> = {
    'instanceSetting.findUnique': () => ({
      legacyFilesBackfilledAt: new Date('2026-11-01'),
      legacyFilesBackfilledScope: DEFAULT_SCOPE,
    }),
    ...overrides,
  };
  const prisma = new Proxy(
    {},
    {
      get: (_target, model: string) =>
        new Proxy(
          {},
          {
            get: (_inner, method: string) => async (args: any) => {
              const op = `${model}.${method}`;
              calls.push({ op, args });
              if (handlers[op]) {
                return handlers[op](args);
              }
              return method === 'findMany' ? [] : { count: 0 };
            },
          },
        ),
    },
  );
  return { prisma: prisma as any, calls };
};

describe('ProjectPurgeService', () => {
  let events: { emitAsync: jest.Mock };
  let legacyBackfill: string;
  let storageConfig: Record<string, unknown>;
  const queue = { add: jest.fn() };
  const config = {
    get: (key: string) => {
      if (key === 'storage') {
        return storageConfig;
      }
      if (key === 'storage.legacyBackfill') {
        return legacyBackfill;
      }
      return undefined;
    },
  };
  const createService = (prisma: any) =>
    new ProjectPurgeService(prisma, events as any, config as any, queue as any);

  beforeEach(() => {
    events = { emitAsync: jest.fn().mockResolvedValue([]) };
    legacyBackfill = 'auto';
    storageConfig = { ...DEFAULT_S3_STORAGE };
  });

  it('never selects a project that may still bill, so it takes no slot of the run', async () => {
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [{ id: 'p-free' }],
    });
    const service = createService(prisma);
    const now = new Date();

    await expect(service.purgeExpired(now)).resolves.toBe(1);

    const query = calls.find((call) => call.op === 'project.findMany');
    expect(query?.args.where).toEqual({
      deletedAt: { not: null },
      purgeAfter: { lte: now },
      subscriptionId: null,
    });
    const deleted = calls.filter((call) => call.op === 'project.deleteMany');
    expect(deleted.map((call) => call.args.where.id)).toEqual(['p-free']);
  });

  it('moves on when one fails and retries it behind the projects already due', async () => {
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [{ id: 'p-broken' }, { id: 'p-ok' }],
      'environment.findMany': (args) => {
        if (args.where.projectId === 'p-broken') {
          throw new Error('db hiccup');
        }
        return [];
      },
    });
    const service = createService(prisma);
    const now = new Date('2026-12-01T00:15:00Z');

    await expect(service.purgeExpired(now)).resolves.toBe(1);
    expect(calls.filter((call) => call.op === 'project.deleteMany')).toHaveLength(1);
    const rescheduled = calls.filter((call) => call.op === 'project.updateMany');
    expect(rescheduled.map((call) => call.args)).toEqual([
      {
        where: { id: 'p-broken', deletedAt: { not: null } },
        data: { purgeAfter: new Date('2026-12-01T01:15:00Z') },
      },
    ]);
  });

  it('tears environments down first, keeps the delete audit entry and drops the project last', async () => {
    const { prisma, calls } = createPrisma({
      'environment.findMany': () => [{ id: 'env-1' }, { id: 'env-2' }],
    });
    events.emitAsync.mockRejectedValueOnce(new Error('CRM unreachable'));
    const service = createService(prisma);

    await service.purgeProject('p-1');

    expect(events.emitAsync).toHaveBeenNthCalledWith(1, ENVIRONMENT_DELETING, {
      environmentId: 'env-1',
    });
    expect(events.emitAsync).toHaveBeenNthCalledWith(2, ENVIRONMENT_DELETING, {
      environmentId: 'env-2',
    });
    const auditFind = calls.find((call) => call.op === 'auditLog.findMany');
    expect(auditFind?.args.where).toEqual({
      projectId: 'p-1',
      NOT: { resourceType: 'project', action: 'delete' },
    });
    expect(calls.at(-1)).toEqual({ op: 'project.deleteMany', args: { where: { id: 'p-1' } } });
  });

  it.each(['auto', 'report'])(
    'purges nothing until the legacy file backfill has finished (%s)',
    async (mode) => {
      legacyBackfill = mode;
      const { prisma, calls } = createPrisma({
        'project.findMany': () => [{ id: 'p-due' }],
        'instanceSetting.findUnique': () => ({ legacyFilesBackfilledAt: null }),
      });

      await expect(createService(prisma).purgeExpired()).resolves.toBe(0);
      expect(calls.some((call) => call.op === 'project.deleteMany')).toBe(false);
      expect(events.emitAsync).not.toHaveBeenCalled();
    },
  );

  it('waits when a new legacy domain is added after an earlier backfill completed', async () => {
    storageConfig = {
      ...DEFAULT_S3_STORAGE,
      legacyPublicUrls: ['https://assets.example.com', 'https://old-cdn.example.com'],
    };
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [{ id: 'p-due' }],
    });

    await expect(createService(prisma).purgeExpired()).resolves.toBe(0);
    expect(calls.some((call) => call.op === 'project.deleteMany')).toBe(false);
    expect(events.emitAsync).not.toHaveBeenCalled();
  });

  it('purges without waiting on local storage even with no backfill flag', async () => {
    storageConfig = { ...DEFAULT_S3_STORAGE, type: 'local', legacyPublicUrls: [] };
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [{ id: 'p-due' }],
      'instanceSetting.findUnique': () => null,
    });

    await expect(createService(prisma).purgeExpired()).resolves.toBe(1);
    expect(calls.some((call) => call.op === 'instanceSetting.findUnique')).toBe(false);
  });

  it('purges without waiting when the legacy file backfill is off', async () => {
    legacyBackfill = 'off';
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [{ id: 'p-due' }],
      'instanceSetting.findUnique': () => null,
    });

    await expect(createService(prisma).purgeExpired()).resolves.toBe(1);
    expect(calls.some((call) => call.op === 'instanceSetting.findUnique')).toBe(false);
  });

  it("deletes the project's files before its content, and fails if they can't be", async () => {
    const { prisma, calls } = createPrisma();
    events.emitAsync.mockImplementation(async (event: string) => {
      if (event === PROJECT_PURGING) {
        calls.push({ op: 'event.projectPurging', args: null });
      }
      return [];
    });

    await createService(prisma).purgeProject('p-1');

    expect(events.emitAsync).toHaveBeenCalledWith(PROJECT_PURGING, { projectId: 'p-1' });
    const ops = calls.map((call) => call.op);
    expect(ops.indexOf('event.projectPurging')).toBeLessThan(ops.indexOf('content.findMany'));

    const { prisma: failing, calls: failingCalls } = createPrisma();
    events.emitAsync.mockRejectedValueOnce(new Error('storage down'));
    await expect(createService(failing).purgeProject('p-1')).rejects.toThrow('storage down');
    expect(failingCalls.some((call) => call.op === 'project.deleteMany')).toBe(false);
  });

  it('only purges a soft-deleted project that still exists', async () => {
    const { prisma, calls } = createPrisma({ 'project.findFirst': () => null });
    const service = createService(prisma);

    await service.purgeProject('p-1');

    expect(calls.map((call) => call.op)).toEqual(['project.findFirst']);
    expect(calls[0].args.where).toEqual({ id: 'p-1', deletedAt: { not: null } });
  });

  it('deletes large tables in batches until they are empty', async () => {
    const full = Array.from({ length: 5000 }, (_, i) => ({ id: `e-${i}` }));
    const pages = [full, [{ id: 'e-last' }]];
    const { prisma, calls } = createPrisma({
      'bizEvent.findMany': () => pages.shift() ?? [],
      'bizEvent.deleteMany': (args) => ({ count: args.where.id.in.length }),
    });
    const service = createService(prisma);

    await service.purgeProject('p-1');

    const batches = calls.filter((call) => call.op === 'bizEvent.deleteMany');
    expect(batches.map((call) => call.args.where.id.in.length)).toEqual([5000, 1]);
  });
});
