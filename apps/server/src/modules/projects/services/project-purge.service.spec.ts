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

  beforeEach(() => {
    events = { emitAsync: jest.fn().mockResolvedValue([]) };
  });

  it('purges due projects but never one that may still bill', async () => {
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [
        { id: 'p-billing', subscriptionId: 'sub_1' },
        { id: 'p-free', subscriptionId: null },
      ],
    });
    const service = new ProjectPurgeService(prisma, events as any, queue as any);

    await expect(service.purgeExpired(new Date())).resolves.toBe(1);

    const deleted = calls.filter((call) => call.op === 'project.deleteMany');
    expect(deleted.map((call) => call.args.where.id)).toEqual(['p-free']);
  });

  it('moves on to the next project when one fails', async () => {
    const { prisma, calls } = createPrisma({
      'project.findMany': () => [
        { id: 'p-broken', subscriptionId: null },
        { id: 'p-ok', subscriptionId: null },
      ],
      'environment.findMany': (args) => {
        if (args.where.projectId === 'p-broken') {
          throw new Error('db hiccup');
        }
        return [];
      },
    });
    const service = new ProjectPurgeService(prisma, events as any, queue as any);

    await expect(service.purgeExpired(new Date())).resolves.toBe(1);
    expect(calls.filter((call) => call.op === 'project.deleteMany')).toHaveLength(1);
  });

  it('tears environments down first, keeps the delete audit entry and drops the project last', async () => {
    const { prisma, calls } = createPrisma({
      'environment.findMany': () => [{ id: 'env-1' }, { id: 'env-2' }],
    });
    events.emitAsync.mockRejectedValueOnce(new Error('CRM unreachable'));
    const service = new ProjectPurgeService(prisma, events as any, queue as any);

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
    const service = new ProjectPurgeService(prisma, events as any, queue as any);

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
    const service = new ProjectPurgeService(prisma, events as any, queue as any);

    await service.purgeProject('p-1');

    const batches = calls.filter((call) => call.op === 'bizEvent.deleteMany');
    expect(batches.map((call) => call.args.where.id.in.length)).toEqual([5000, 1]);
  });
});
