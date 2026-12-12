import { FileStorageService } from '@/modules/file-storage/services/file-storage.service';
import { ownerPrefix } from '@/modules/file-storage/utils/file-path.util';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'nestjs-prisma';
import { purgeLegacyFiles } from '../legacy/legacy-purge';
import { fileOwner } from '../utils/file-owner.util';
import { lockFile } from '../utils/lock-file.util';

@Injectable()
export class FileCleanupService {
  private readonly logger = new Logger(FileCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
  ) {}

  async expirePending(now = new Date()) {
    const candidates = await this.prisma.file.findMany({
      where: { status: 'PENDING', expiresAt: { lte: now } },
      select: { id: true },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    for (const { id } of candidates) {
      try {
        await this.prisma.$transaction(
          async (tx) => {
            const file = await lockFile(tx, id);
            if (file?.status !== 'PENDING' || !file.expiresAt || file.expiresAt > now) return;
            await this.storage.deletePendingUpload({ owner: fileOwner(file), fileId: id });
            await tx.file.delete({ where: { id } });
          },
          { timeout: 30_000 },
        );
      } catch (error) {
        this.logger.error(`Could not expire pending file ${id}`, error as Error);
        // Move failed rows behind other candidates without reopening the upload.
        await this.prisma.file.updateMany({
          where: { id, status: 'PENDING', expiresAt: { lte: now } },
          data: { updatedAt: now },
        });
      }
    }
  }

  // The caller has already checked deletion, billing and the grace period.
  // A live project lock held by completion prevents soft deletion until
  // the last copy has settled. No new copies can start after that.
  async purgeProjectFiles(projectId: string) {
    const prefix = ownerPrefix({ type: 'project', id: projectId });
    await purgeLegacyFiles(this.prisma, this.storage, projectId, prefix);
    if (!this.storage.managedUploadsEnabled) {
      // Signing always creates a row first. Even with uploads disabled,
      // preserve that evidence if the storage credentials have since gone.
      const file = await this.prisma.file.findFirst({ where: { projectId }, select: { id: true } });
      if (!file) return;
    }
    // Drain both prefixes, even when an interrupted write left no matching row.
    await this.storage.deleteProjectFiles(projectId);
  }
}
