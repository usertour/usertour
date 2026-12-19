import { FileStatus, type Prisma, type PrismaClient } from '@prisma/client';
import { UPLOAD_IMAGE_MIME_TYPES } from '@usertour/constants';

import type { StorageDriver } from '@/modules/storage/types/storage-driver.type';
import type { StoredObjectInfo } from '@/modules/storage/types/stored-object-info.type';

import type { LegacyFileUses } from '../types/legacy-file-uses.type';
import type { LegacyFilesReport } from '../types/legacy-files-report.type';
import { collectLegacyFileKeys } from '../utils/legacy-file-key.util';

const SCAN_BATCH_SIZE = 500;
const HEAD_CONCURRENCY = 10;
const INSERT_BATCH_SIZE = 1000;
/** File.size is a 32-bit Int. */
const MAX_RECORDED_SIZE = 2 ** 31 - 1;

const IMAGE_TYPES: ReadonlySet<string> = new Set(UPLOAD_IMAGE_MIME_TYPES);

type Page = { where: { id?: { gt: string } }; orderBy: { id: 'asc' }; take: number };

const OWNER = { content: { select: { environment: { select: { projectId: true } } } } } as const;

/** The `{uuid}` folder of a legacy key. */
const legacyFolder = (key: string) => key.slice(0, key.indexOf('/'));

export type LegacyFilesPrisma = Pick<
  PrismaClient,
  'project' | 'theme' | 'content' | 'version' | 'step' | 'versionOnLocalization' | 'file'
>;

export type LegacyFilesStorage = Pick<StorageDriver, 'head'>;

export type LegacyFilesBackfillOptions = {
  /** Public base URLs whose `{uuid}/{name}` references should be matched. */
  baseUrls: readonly string[];
  /** When true, writes `File` rows; when false (default), runs as a read-only dry run. */
  apply?: boolean;
  /** Optional project filter; scans every project when omitted. */
  projectIds?: string[];
};

/** Trims, removes trailing slashes, and deduplicates base URLs. */
export const normalizeLegacyBaseUrls = (baseUrls: readonly string[]): string[] => [
  ...new Set(baseUrls.map((url) => url.trim().replace(/\/+$/, '')).filter(Boolean)),
];

/**
 * Manual one-off backfill for files uploaded before managed files existed
 * (ADR 0024): objects at `{uuid}/{file name}` that project data points at by
 * URL. Copying content copied the URL, so several projects may use one
 * object. Each project that uses one gets its own row (`legacy = true`), and
 * `ProjectFilesPurgeService` deletes the object only with the last row that
 * has its key.
 */
export class LegacyFilesService {
  constructor(
    private readonly prisma: LegacyFilesPrisma,
    private readonly storage: LegacyFilesStorage,
  ) {}

  /**
   * Scans project data for legacy URLs under `baseUrls`, verifies each key
   * exists in storage via HEAD, builds a summary report, and (when `apply` is
   * true) registers missing `File` rows idempotently.
   */
  async backfill({
    baseUrls,
    apply = false,
    projectIds,
  }: LegacyFilesBackfillOptions): Promise<LegacyFilesReport> {
    const normalizedUrls = normalizeLegacyBaseUrls(baseUrls);
    if (normalizedUrls.length === 0) {
      throw new Error(
        'No base URLs configured to match legacy files. Set STORAGE_PUBLIC_URL (or AWS_S3_DOMAIN) or pass --domain <url>.',
      );
    }

    const uses = await this.findUses(normalizedUrls, projectIds);
    const objects = await this.inspect(uses.keys());

    // Each old upload had a folder of its own holding one object, and one URL
    // may give a few candidate keys in that folder. An upload is missing only
    // when none of them exists; it is listed once, by its longest key.
    const foundFolders = new Set<string>();
    for (const [key, object] of objects) {
      if (object) {
        foundFolders.add(legacyFolder(key));
      }
    }
    const missing = new Map<string, string>();

    const projects = new Set<string>();
    const report: LegacyFilesReport = {
      projects: 0,
      keys: 0,
      references: 0,
      bytes: 0,
      sharedKeys: [],
      missingKeys: [],
      nonImageKeys: [],
      registered: 0,
    };
    for (const [key, referencingProjects] of uses) {
      const object = objects.get(key);
      if (!object) {
        const folder = legacyFolder(key);
        if (!foundFolders.has(folder) && (missing.get(folder)?.length ?? 0) < key.length) {
          missing.set(folder, key);
        }
        continue;
      }
      report.keys++;
      report.references += referencingProjects.size;
      report.bytes += object.size;
      for (const projectId of referencingProjects) {
        projects.add(projectId);
      }
      if (referencingProjects.size > 1) {
        report.sharedKeys.push({ key, projects: referencingProjects.size });
      }
      if (!IMAGE_TYPES.has(object.contentType ?? '')) {
        report.nonImageKeys.push(key);
      }
    }
    report.projects = projects.size;
    report.missingKeys = [...missing.values()];
    report.sharedKeys.sort((a, b) => b.projects - a.projects);

    if (apply) {
      report.registered = await this.register(uses, objects);
    }
    return report;
  }

  /**
   * The legacy file keys used by the given projects (all projects when
   * omitted), soft-deleted rows included: everything a project still owns.
   * Keys are found by URL only; whether an object exists is `inspect`'s job.
   */
  async findUses(baseUrls: readonly string[], projectIds?: string[]): Promise<LegacyFileUses> {
    const uses: LegacyFileUses = new Map();
    const normalizedUrls = normalizeLegacyBaseUrls(baseUrls);
    if (normalizedUrls.length === 0) {
      return uses;
    }
    const add = (projectId: string, ...values: unknown[]) => {
      const keys = new Set<string>();
      for (const value of values) {
        collectLegacyFileKeys(value, normalizedUrls, keys);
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
