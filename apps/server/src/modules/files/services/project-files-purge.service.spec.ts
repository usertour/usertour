import type { Prisma } from '@prisma/client';
import type { PrismaService } from 'nestjs-prisma';

import { StorageUnavailableError } from '@/modules/common/errors/errors';
import type { StorageService } from '@/modules/storage/services/storage.service';

import { ProjectFilesPurgeService } from './project-files-purge.service';

type Row = { id: string; projectId: string; key: string; legacy: boolean };

describe('ProjectFilesPurgeService', () => {
  it('deletes a shared legacy object exactly once when two projects purge concurrently', async () => {
    const SHARED = '5d9975de-f095-40ee-a6f9-8da3c3c38515/shared.png';
    const rows = new Map<string, Row>([
      ['f-a', { id: 'f-a', projectId: 'p-a', key: SHARED, legacy: true }],
      ['f-b', { id: 'f-b', projectId: 'p-b', key: SHARED, legacy: true }],
    ]);
    const objects = new Set([SHARED]);

    // Serialize $transaction calls on the shared legacy key just like Postgres
    // SELECT ... FOR UPDATE does across two connections.
    let txLock = Promise.resolve();
    const file = {
      findMany: jest.fn(async ({ where }: { where: { projectId: string } }) =>
        [...rows.values()].filter((row) => row.projectId === where.projectId),
      ),
      deleteMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) => {
        for (const id of where.id?.in ?? []) {
          rows.delete(id);
        }
        return { count: where.id?.in.length ?? 0 };
      }),
    };
    const prisma = {
      file,
      $transaction: jest.fn(async <T>(run: (tx: unknown) => Promise<T>): Promise<T> => {
        const prev = txLock;
        let release!: () => void;
        txLock = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        try {
          const tx = {
            file,
            $queryRaw: jest.fn(async (sql: Prisma.Sql) => {
              const keys = new Set(sql.values as string[]);
              return [...rows.values()]
                .filter((row) => keys.has(row.key))
                .sort((a, b) => a.key.localeCompare(b.key) || a.id.localeCompare(b.id));
            }),
          };
          return await run(tx);
        } finally {
          release();
        }
      }),
    } as unknown as PrismaService;

    const deletedBatches: string[][] = [];
    const storage = {
      isEnabled: () => true,
      deleteMany: jest.fn(async (keys: string[]) => {
        // Yield so the two purges overlap around storage I/O.
        await Promise.resolve();
        deletedBatches.push(keys);
        for (const key of keys) {
          objects.delete(key);
        }
      }),
      deletePrefix: jest.fn(async () => 0),
    } as unknown as StorageService;

    const service = new ProjectFilesPurgeService(prisma, storage);

    await Promise.all([service.purgeProjectFiles('p-a'), service.purgeProjectFiles('p-b')]);

    expect(rows.size).toBe(0);
    expect(objects.size).toBe(0);
    expect(deletedBatches).toEqual([[SHARED]]);
  });

  it('keeps an exclusive legacy row intact when storage deletion fails', async () => {
    const OWN = '6e0a86ef-0106-41ff-b7fa-9eb4d4d49626/own.png';
    const rows = new Map<string, Row>([
      ['f-a', { id: 'f-a', projectId: 'p-a', key: OWN, legacy: true }],
    ]);
    const file = {
      findMany: jest.fn(async ({ where }: { where: { projectId: string } }) =>
        [...rows.values()].filter((row) => row.projectId === where.projectId),
      ),
      deleteMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) => {
        for (const id of where.id?.in ?? []) {
          rows.delete(id);
        }
        return { count: where.id?.in.length ?? 0 };
      }),
    };
    const prisma = {
      file,
      $transaction: jest.fn(
        async <T>(run: (tx: unknown) => Promise<T>): Promise<T> =>
          run({
            file,
            $queryRaw: jest.fn(async (sql: Prisma.Sql) => {
              const keys = new Set(sql.values as string[]);
              return [...rows.values()].filter((row) => keys.has(row.key));
            }),
          }),
      ),
    } as unknown as PrismaService;
    const storage = {
      isEnabled: () => true,
      deleteMany: jest.fn(async () => {
        throw new Error('S3 down');
      }),
      deletePrefix: jest.fn(async () => 0),
    } as unknown as StorageService;

    const service = new ProjectFilesPurgeService(prisma, storage);

    await expect(service.purgeProjectFiles('p-a')).rejects.toThrow('S3 down');
    expect(rows.has('f-a')).toBe(true);
  });

  it('fails when storage is unavailable and the project owns file rows, but skips cleanly when it has none', async () => {
    const count = jest.fn();
    const prisma = { file: { count } } as unknown as PrismaService;
    const storage = { isEnabled: () => false } as unknown as StorageService;
    const service = new ProjectFilesPurgeService(prisma, storage);

    count.mockResolvedValueOnce(2);
    await expect(service.purgeProjectFiles('p-a')).rejects.toBeInstanceOf(StorageUnavailableError);

    count.mockResolvedValueOnce(0);
    await expect(service.purgeProjectFiles('p-b')).resolves.toBeUndefined();
  });
});
