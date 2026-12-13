import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from 'nestjs-prisma';

import { StorageUnavailableError } from '@/modules/common/errors/errors';
import type { Config } from '@/modules/common/types/config.type';
import { PROJECT_PURGING } from '@/modules/projects/constants/project-purging.constant';
import type { ProjectPurgingPayload } from '@/modules/projects/types/project-purging-payload.type';
import { StorageService } from '@/modules/storage/services/storage.service';

import { pendingFileKey, projectFilesPrefix } from '../utils/file-key.util';
import { LegacyFilesService } from './legacy-files.service';

const BATCH_SIZE = 200;
const DELETE_CONCURRENCY = 10;

type FileToPurge = { id: string; key: string; legacy: boolean };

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
      await this.deleteObjects(await this.keysToDelete(projectId, rows, keepLegacy));
      await this.prisma.file.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
      if (rows.length < BATCH_SIZE) {
        break;
      }
    }
    // Also takes what no row names: the published object of an upload that
    // never finished (its row still holds the pending key).
    await this.storage.deletePrefix(projectFilesPrefix(projectId));
  }

  /**
   * The objects these rows own: a file's object and its pending upload (the
   * pending copy of a published file stays when deleting it after publishing
   * failed). A legacy object's URL may be used by several projects, so it is
   * deleted only with the last row that has its key.
   */
  private async keysToDelete(
    projectId: string,
    rows: FileToPurge[],
    keepLegacy: boolean,
  ): Promise<string[]> {
    const keys = new Set(
      rows.filter((row) => !row.legacy).flatMap((row) => [row.key, pendingFileKey(row.id)]),
    );
    const legacyKeys = keepLegacy ? [] : rows.filter((row) => row.legacy).map((row) => row.key);
    if (legacyKeys.length > 0) {
      const shared = await this.prisma.file.findMany({
        where: { key: { in: legacyKeys }, projectId: { not: projectId } },
        select: { key: true },
        distinct: ['key'],
      });
      const sharedKeys = new Set(shared.map((row) => row.key));
      for (const key of legacyKeys) {
        if (!sharedKeys.has(key)) {
          keys.add(key);
        }
      }
    }
    return [...keys];
  }

  private async deleteObjects(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += DELETE_CONCURRENCY) {
      await Promise.all(
        keys.slice(i, i + DELETE_CONCURRENCY).map((key) => this.storage.delete(key)),
      );
    }
  }

  private legacyBackfillMode(): Config['storage']['legacyBackfill'] {
    return this.configService.get<Config['storage']['legacyBackfill']>(
      'storage.legacyBackfill',
    ) as Config['storage']['legacyBackfill'];
  }
}
