import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'nestjs-prisma';

import { StorageUnavailableError } from '@/modules/common/errors/errors';
import type { Config } from '@/modules/common/types/config.type';
import { PROJECT_PURGING } from '@/modules/projects/constants/project-purging.constant';
import type { ProjectPurgingPayload } from '@/modules/projects/types/project-purging-payload.type';
import { StorageService } from '@/modules/storage/services/storage.service';

import { pendingFileKey, projectFilesPrefix } from '../utils/file-key.util';
import { LegacyFilesService } from './legacy-files.service';

const BATCH_SIZE = 200;

type FileToPurge = { id: string; key: string; legacy: boolean };
type LockedLegacyRow = { id: string; projectId: string; key: string };

/**
 * Deletes a purged project's files (ADR 0024). Objects go before their rows,
 * so a purge that fails half-way leaves rows naming whatever is left, and the
 * retry finds it. Then everything still under the project's prefix goes.
 */
@Injectable()
export class ProjectFilesPurgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly configService: ConfigService,
    private readonly legacyFiles: LegacyFilesService,
  ) {}

  @OnEvent(PROJECT_PURGING, { promisify: true, suppressErrors: false })
  async onProjectPurging({ projectId }: ProjectPurgingPayload): Promise<void> {
    await this.purgeProjectFiles(projectId);
  }

  async purgeProjectFiles(projectId: string): Promise<void> {
    // With the backfill off, legacy files were never all registered, so
    // another project may use one with no row saying so: keep them all.
    const keepLegacy = this.legacyBackfillMode() === 'off';
    if (!keepLegacy) {
      // Rows for legacy files the backfill didn't register for this project
      // (written while it ran, copied in since): otherwise one only this
      // project uses would never be deleted.
      await this.legacyFiles.registerProjectFiles(projectId);
    }

    if (!this.storage.isEnabled()) {
      const needStorage = await this.prisma.file.count({
        where: { projectId, ...(keepLegacy ? { legacy: false } : {}) },
      });
      if (needStorage > 0) {
        throw new StorageUnavailableError();
      }
      await this.prisma.file.deleteMany({ where: { projectId } });
      return;
    }

    for (;;) {
      const rows = await this.prisma.file.findMany({
        where: { projectId },
        select: { id: true, key: true, legacy: true },
        take: BATCH_SIZE,
      });
      if (rows.length === 0) {
        break;
      }
      const { keysToDelete, rowIdsToDelete } = await this.partitionBatch(
        projectId,
        rows,
        keepLegacy,
      );
      if (keysToDelete.length > 0) {
        await this.storage.deleteMany(keysToDelete);
      }
      if (rowIdsToDelete.length > 0) {
        await this.prisma.file.deleteMany({ where: { id: { in: rowIdsToDelete } } });
      }
      if (rows.length < BATCH_SIZE) {
        break;
      }
    }
    // Also takes what no row names: the published object of an upload that
    // never finished (its row still holds the pending key).
    await this.storage.deletePrefix(projectFilesPrefix(projectId));
  }

  /**
   * Decides which objects and rows of a batch to delete after this call.
   *
   * - Non-legacy rows: delete both the file's object and its `pending/{id}`
   *   copy (deleting the pending copy after publishing is best-effort), then
   *   drop the row.
   * - Legacy rows when `keepLegacy` is false: lock every row sharing those
   *   keys in deterministic order inside a short DB-only transaction (never
   *   holding locks across storage I/O). If another project still has a row
   *   for a key, drop THIS project's row inside the transaction and keep the
   *   object — the other project remains responsible for it. If THIS project
   *   is the last row for a key, keep the row until storage deletion succeeds,
   *   so a failed delete stays retryable.
   */
  private async partitionBatch(
    projectId: string,
    rows: FileToPurge[],
    keepLegacy: boolean,
  ): Promise<{ keysToDelete: string[]; rowIdsToDelete: string[] }> {
    const nonLegacy = rows.filter((row) => !row.legacy);
    const legacy = rows.filter((row) => row.legacy);
    const keysToDelete = new Set(nonLegacy.flatMap((row) => [row.key, pendingFileKey(row.id)]));
    const rowIdsToDelete = nonLegacy.map((row) => row.id);

    if (legacy.length === 0) {
      return { keysToDelete: [...keysToDelete], rowIdsToDelete };
    }
    if (keepLegacy) {
      for (const row of legacy) {
        rowIdsToDelete.push(row.id);
      }
      return { keysToDelete: [...keysToDelete], rowIdsToDelete };
    }

    const legacyKeys = [...new Set(legacy.map((row) => row.key))];
    const exclusiveLegacy = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<LockedLegacyRow[]>(
        Prisma.sql`
          SELECT id, "projectId", key
          FROM "File"
          WHERE key IN (${Prisma.join(legacyKeys)})
          ORDER BY key ASC, id ASC
          FOR UPDATE
        `,
      );
      const sharedKeys = new Set(
        locked.filter((row) => row.projectId !== projectId).map((row) => row.key),
      );
      const ownKeys = new Set(
        locked.filter((row) => row.projectId === projectId).map((row) => row.key),
      );
      const sharedRowIds = legacy
        .filter((row) => ownKeys.has(row.key) && sharedKeys.has(row.key))
        .map((row) => row.id);
      if (sharedRowIds.length > 0) {
        await tx.file.deleteMany({ where: { id: { in: sharedRowIds } } });
      }
      return legacy.filter((row) => ownKeys.has(row.key) && !sharedKeys.has(row.key));
    });

    for (const row of exclusiveLegacy) {
      keysToDelete.add(row.key);
      rowIdsToDelete.push(row.id);
    }
    return { keysToDelete: [...keysToDelete], rowIdsToDelete };
  }

  private legacyBackfillMode(): Config['storage']['legacyBackfill'] {
    return this.configService.get<Config['storage']['legacyBackfill']>(
      'storage.legacyBackfill',
    ) as Config['storage']['legacyBackfill'];
  }
}
