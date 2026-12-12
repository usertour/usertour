import { ENVIRONMENT_DELETING } from '@/modules/environments/constants/environment-deleting.constant';

import { ProjectPurgeService } from './project-purge.service';

type Handler = (args: any) => unknown;

/**
 * A Prisma stand-in that answers every model call: findMany → [], anything
 * else → { count: 0 }, unless a handler is registered for `model.op`. Records
 * the call order so the test can check what runs last.
 */
const createPrisma = (handlers: Record<string, Handler> = {}) => {
  const calls: { op: string; args: any }[] = [];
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
  const queue = { add: jest.fn() };
  let files: { purgeProjectFiles: jest.Mock };

  beforeEach(() => {
    files = { purgeProjectFiles: jest.fn().mockResolvedValue(undefined) };
    events = { emitAsync: jest.fn().mockResolvedValue([]) };
  });

  it('never selects a project that may still bill, so it takes no slot of the run', async () => {
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [{ id: 'p-free' }],
    });
    const service = new ProjectPurgeService(prisma, events as any, queue as any, files as any);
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
    const service = new ProjectPurgeService(prisma, events as any, queue as any, files as any);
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
    const service = new ProjectPurgeService(prisma, events as any, queue as any, files as any);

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

  it('only purges a soft-deleted project that still exists', async () => {
    const { prisma, calls } = createPrisma({ 'project.findFirst': () => null });
    const service = new ProjectPurgeService(prisma, events as any, queue as any, files as any);

    await service.purgeProject('p-1');

    expect(calls.map((call) => call.op)).toEqual(['project.findFirst']);
    expect(calls[0].args.where).toEqual({
      id: 'p-1',
      deletedAt: { not: null },
      purgeAfter: { lte: expect.any(Date) },
      subscriptionId: null,
    });
    expect(files.purgeProjectFiles).not.toHaveBeenCalled();
  });

  it('retains all project data and schedules a retry after a storage failure', async () => {
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [{ id: 'p-1' }],
    });
    files.purgeProjectFiles.mockRejectedValueOnce(new Error('storage failure'));
    const service = new ProjectPurgeService(prisma, events as any, queue as any, files as any);
    const now = new Date();
    await expect(service.purgeExpired(now)).resolves.toEqual(0);
    expect(files.purgeProjectFiles).toHaveBeenCalledWith('p-1');
    expect(events.emitAsync).not.toHaveBeenCalled();
    expect(calls.map(({ op }) => op)).toEqual([
      'project.findMany',
      'project.findFirst',
      'project.updateMany',
    ]);
    expect(calls[2].args.data.purgeAfter).toEqual(new Date(now.getTime() + 3600000));
  });

  it('deletes large tables in batches until they are empty', async () => {
    const full = Array.from({ length: 5000 }, (_, i) => ({ id: `e-${i}` }));
    const pages = [full, [{ id: 'e-last' }]];
    const { prisma, calls } = createPrisma({
      'bizEvent.findMany': () => pages.shift() ?? [],
      'bizEvent.deleteMany': (args) => ({ count: args.where.id.in.length }),
    });
    const service = new ProjectPurgeService(prisma, events as any, queue as any, files as any);

    await service.purgeProject('p-1');

    const batches = calls.filter((call) => call.op === 'bizEvent.deleteMany');
    expect(batches.map((call) => call.args.where.id.in.length)).toEqual([5000, 1]);
  });
});
