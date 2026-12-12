import { FileCleanupService } from './file-cleanup.service';

function setup() {
  const prisma = {
    file: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      delete: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn((fn) => fn(prisma)),
    $queryRaw: jest.fn(),
  };
  const storage = {
    managedUploadsEnabled: true,
    deleteProjectFiles: jest.fn(),
    deletePendingUpload: jest.fn(),
  };
  const service = new FileCleanupService(prisma as never, storage as never);
  return { prisma, storage, service };
}

describe('FileCleanupService', () => {
  it('only attempts the two owned prefixes even when no file rows remain', async () => {
    const { storage, service } = setup();
    await service.purgeProjectFiles('p1');
    expect(storage.deleteProjectFiles).toHaveBeenCalledWith('p1');
  });

  it('skips unused storage but keeps evidence if storage is disabled after use', async () => {
    const { prisma, storage, service } = setup();
    storage.managedUploadsEnabled = false;
    await service.purgeProjectFiles('empty');
    expect(storage.deleteProjectFiles).not.toHaveBeenCalled();
    prisma.file.findFirst.mockResolvedValueOnce({ id: 'f1' });
    storage.deleteProjectFiles.mockRejectedValueOnce(new Error('missing credentials'));
    await expect(service.purgeProjectFiles('p1')).rejects.toThrow('missing credentials');
  });

  it('does not discard legacy evidence or follow paths outside the owner prefix', async () => {
    const { prisma, storage, service } = setup();
    prisma.file.findMany.mockResolvedValueOnce([{ id: 'legacy', path: 'users/u1/file.png' }]);
    await expect(service.purgeProjectFiles('p1')).rejects.toThrow('reconciliation');
    expect(storage.deleteProjectFiles).not.toHaveBeenCalled();
  });

  it('checks the locked state again, preserves failed uploads for retry and continues', async () => {
    const { prisma, storage, service } = setup();
    const expired = { status: 'PENDING', projectId: 'p1', expiresAt: new Date(0) };
    prisma.file.findMany.mockResolvedValueOnce(
      ['finished', 'gone', 'failed', 'ok'].map((id) => ({ id })),
    );
    prisma.$queryRaw
      .mockResolvedValueOnce([{ ...expired, status: 'UPLOADED' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([expired])
      .mockResolvedValueOnce([expired]);
    storage.deletePendingUpload.mockRejectedValueOnce(new Error('offline'));
    await service.expirePending();
    expect(prisma.file.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 200 }));
    expect(storage.deletePendingUpload).toHaveBeenCalledTimes(2);
    expect(prisma.file.updateMany.mock.calls[0][0].where).toMatchObject({
      id: 'failed',
      status: 'PENDING',
    });
    expect(prisma.file.delete).toHaveBeenCalledTimes(1);
    expect(prisma.file.delete).toHaveBeenCalledWith({ where: { id: 'ok' } });
  });
});
