import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileStatus, type Prisma } from '@prisma/client';
import { PrismaService } from 'nestjs-prisma';

import { StorageService } from '@/modules/storage/services/storage.service';
import type { StoredObjectInfo } from '@/modules/storage/types/stored-object-info.type';

import type { LegacyFileUses } from '../types/legacy-file-uses.type';
import { collectLegacyFileKeys } from '../utils/legacy-file-key.util';

const SCAN_BATCH_SIZE = 500;
const HEAD_CONCURRENCY = 10;
const INSERT_BATCH_SIZE = 1000;
/** File.size is a 32-bit Int. */
const MAX_RECORDED_SIZE = 2 ** 31 - 1;

type Page = { where: { id?: { gt: string } }; orderBy: { id: 'asc' }; take: number };

const OWNER = { content: { select: { environment: { select: { projectId: true } } } } } as const;

/**
 * Files uploaded before files were tracked (ADR 0024): objects at
 * `{uuid}/{file name}` that project data points at by URL. Copying content
 * copied the URL, so several projects may use one object. Each project that
 * uses one gets its own row (legacy = true), and the object is deleted only
 * with the last row that has its key.
 */
@Injectable()
export class LegacyFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * The legacy file keys used by the given projects (all projects when
   * omitted), soft-deleted rows included: everything a project still owns.
   * Keys are found by URL only; whether an object exists is `inspect`'s job.
   */
  async findUses(projectIds?: string[]): Promise<LegacyFileUses> {
    const uses: LegacyFileUses = new Map();
    const baseUrls = this.configService.get<string[]>('storage.legacyPublicUrls') ?? [];
    if (baseUrls.length === 0) {
      return uses;
    }
    const add = (projectId: string, ...values: unknown[]) => {
      const keys = new Set<string>();
      for (const value of values) {
        collectLegacyFileKeys(value, baseUrls, keys);
      }
      for (const key of keys) {
        const users = uses.get(key) ?? new Set<string>();
        users.add(projectId);
        uses.set(key, users);
      }
    };

    const ids = projectIds ? { in: projectIds } : undefined;
    const contents: Prisma.ContentWhereInput = ids
      ? { OR: [{ projectId: ids }, { environment: { projectId: ids } }] }
      : {};
    const versions: Prisma.VersionWhereInput = ids ? { content: contents } : {};

    await this.scan(
      (page) =>
        this.prisma.project.findMany({
          ...page,
          where: { AND: [page.where, ids ? { id: ids } : {}, { logoUrl: { not: null } }] },
          select: { id: true, logoUrl: true },
        }),
      (row) => add(row.id, row.logoUrl),
    );
    await this.scan(
      (page) =>
        this.prisma.theme.findMany({
          ...page,
          where: { AND: [page.where, ids ? { projectId: ids } : {}] },
          select: { id: true, projectId: true, settings: true, variations: true },
        }),
      (row) => add(row.projectId, row.settings, row.variations),
    );
    await this.scan(
      (page) =>
        this.prisma.content.findMany({
          ...page,
          where: { AND: [page.where, contents] },
          select: { id: true, config: true, environment: { select: { projectId: true } } },
        }),
      (row) => add(row.environment.projectId, row.config),
    );
    await this.scan(
      (page) =>
        this.prisma.version.findMany({
          ...page,
          where: { AND: [page.where, versions] },
          select: { id: true, data: true, config: true, ...OWNER },
        }),
      (row) => add(row.content.environment.projectId, row.data, row.config),
    );
    await this.scan(
      (page) =>
        this.prisma.step.findMany({
          ...page,
          where: { AND: [page.where, ids ? { version: versions } : {}] },
          select: {
            id: true,
            data: true,
            target: true,
            trigger: true,
            setting: true,
            screenshot: true,
            version: { select: OWNER },
          },
        }),
      (row) =>
        add(
          row.version.content.environment.projectId,
          row.data,
          row.target,
          row.trigger,
          row.setting,
          row.screenshot,
        ),
    );
    await this.scan(
      (page) =>
        this.prisma.versionOnLocalization.findMany({
          ...page,
          where: { AND: [page.where, ids ? { version: versions } : {}] },
          select: { id: true, localized: true, backup: true, version: { select: OWNER } },
        }),
      (row) => add(row.version.content.environment.projectId, row.localized, row.backup),
    );
    return uses;
  }

  /** Each key's object, or null when there is none. */
  async inspect(keys: Iterable<string>): Promise<Map<string, StoredObjectInfo | null>> {
    const pending = [...keys];
    const objects = new Map<string, StoredObjectInfo | null>();
    for (let i = 0; i < pending.length; i += HEAD_CONCURRENCY) {
      await Promise.all(
        pending.slice(i, i + HEAD_CONCURRENCY).map(async (key) => {
          objects.set(key, await this.storage.head(key));
        }),
      );
    }
    return objects;
  }

  /** Creates a legacy row per project and existing object; returns how many were new. */
  async register(
    uses: LegacyFileUses,
    objects: Map<string, StoredObjectInfo | null>,
  ): Promise<number> {
    const now = new Date();
    const rows: Prisma.FileCreateManyInput[] = [];
    for (const [key, projectIds] of uses) {
      const object = objects.get(key);
      if (!object) {
        continue;
      }
      for (const projectId of projectIds) {
        rows.push({
          projectId,
          key,
          legacy: true,
          status: FileStatus.UPLOADED,
          mimeType: object.contentType || 'application/octet-stream',
          size: Math.min(object.size, MAX_RECORDED_SIZE),
          completedAt: now,
        });
      }
    }
    let created = 0;
    for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
      const { count } = await this.prisma.file.createMany({
        data: rows.slice(i, i + INSERT_BATCH_SIZE),
        skipDuplicates: true,
      });
      created += count;
    }
    return created;
  }

  /**
   * Registers the legacy files a project uses that have no row for it yet
   * (content written while the backfill ran, or copied in from another
   * project since), so purging it accounts for every one.
   */
  async registerProjectFiles(projectId: string): Promise<number> {
    const uses = await this.findUses([projectId]);
    if (uses.size === 0) {
      return 0;
    }
    const registered = await this.prisma.file.findMany({
      where: { projectId, key: { in: [...uses.keys()] } },
      select: { key: true },
    });
    for (const { key } of registered) {
      uses.delete(key);
    }
    if (uses.size === 0) {
      return 0;
    }
    return this.register(uses, await this.inspect(uses.keys()));
  }

  /** Visits every row `find` returns, a page at a time, in id order. */
  private async scan<T extends { id: string }>(
    find: (page: Page) => Promise<T[]>,
    visit: (row: T) => void,
  ): Promise<void> {
    let after: string | undefined;
    for (;;) {
      const rows = await find({
        where: after ? { id: { gt: after } } : {},
        orderBy: { id: 'asc' },
        take: SCAN_BATCH_SIZE,
      });
      for (const row of rows) {
        visit(row);
      }
      if (rows.length < SCAN_BATCH_SIZE) {
        return;
      }
      after = rows[rows.length - 1].id;
    }
  }
}
