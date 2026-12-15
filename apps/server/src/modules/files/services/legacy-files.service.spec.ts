import { FileStatus } from '@prisma/client';

import type { StoredObjectInfo } from '@/modules/storage/types/stored-object-info.type';

import {
  type LegacyFilesPrisma,
  LegacyFilesService,
  type LegacyFilesStorage,
  normalizeLegacyBaseUrls,
} from './legacy-files.service';

const LOGO_KEY = '11111111-1111-4111-8111-111111111111/logo.png';
const SHARED_KEY = '22222222-2222-4222-8222-222222222222/shared.png';
const SPACE_KEY = '33333333-3333-4333-8333-333333333333/my photo.png';
const MISSING_FOLDER = '44444444-4444-4444-8444-444444444444';
const PDF_KEY = '55555555-5555-4555-8555-555555555555/doc.pdf';

type MockTables = {
  projects?: { id: string; logoUrl: string | null }[];
  themes?: { id: string; projectId: string; settings: unknown; variations: unknown }[];
  contents?: { id: string; config: unknown; environment: { projectId: string } }[];
  versions?: {
    id: string;
    data: unknown;
    config: unknown;
    content: { environment: { projectId: string } };
  }[];
  steps?: {
    id: string;
    data: unknown;
    target: unknown;
    trigger: unknown;
    setting: unknown;
    screenshot: unknown;
    version: { content: { environment: { projectId: string } } };
  }[];
  localizations?: {
    id: string;
    localized: unknown;
    backup: unknown;
    version: { content: { environment: { projectId: string } } };
  }[];
};

const createMockPrisma = (tables: MockTables = {}) => {
  const inserted = new Set<string>();
  const createdRows: { projectId: string; key: string; legacy: boolean; status: FileStatus }[] = [];
  const createMany = jest.fn(async ({ data }: { data: typeof createdRows }) => {
    let count = 0;
    for (const row of data) {
      const id = `${row.projectId}:${row.key}`;
      if (!inserted.has(id)) {
        inserted.add(id);
        createdRows.push(row);
        count++;
      }
    }
    return { count };
  });

  const once = <T>(rows: T[] = []) => {
    let served = false;
    return jest.fn(async () => {
      if (served) {
        return [];
      }
      served = true;
      return rows;
    });
  };

  const prisma = {
    project: { findMany: once(tables.projects) },
    theme: { findMany: once(tables.themes) },
    content: { findMany: once(tables.contents) },
    version: { findMany: once(tables.versions) },
    step: { findMany: once(tables.steps) },
    versionOnLocalization: { findMany: once(tables.localizations) },
    file: { createMany },
  } as unknown as LegacyFilesPrisma;

  return { prisma, createMany, createdRows };
};

describe('LegacyFilesService', () => {
  it('normalizes and deduplicates base URLs', () => {
    expect(
      normalizeLegacyBaseUrls([
        ' https://cdn.example.com/// ',
        'https://cdn.example.com',
        '',
        'https://old.example.com/',
      ]),
    ).toEqual(['https://cdn.example.com', 'https://old.example.com']);
  });

  it('rejects running without any base URLs', async () => {
    const { prisma } = createMockPrisma();
    const storage: LegacyFilesStorage = { head: jest.fn() };
    const service = new LegacyFilesService(prisma, storage);

    await expect(service.backfill({ baseUrls: ['  ', ''] })).rejects.toThrow(/No base URLs/);
    expect(storage.head).not.toHaveBeenCalled();
  });

  it('reports findings without writing in dry-run mode and deduplicates missing folder candidates', async () => {
    const base = 'https://assets.example.com';
    const extra = 'https://old-cdn.example.com';
    const { prisma, createMany } = createMockPrisma({
      projects: [
        { id: 'p-1', logoUrl: `${base}/${LOGO_KEY}` },
        { id: 'p-2', logoUrl: `${extra}/${SHARED_KEY}` },
      ],
      themes: [
        {
          id: 't-1',
          projectId: 'p-1',
          settings: {
            shared: `${base}/${SHARED_KEY}`,
            // Produces two candidate keys ("my" and "my photo.png"); only the
            // real object exists, so the folder must not be listed as missing.
            spaced: `${base}/${SPACE_KEY}`,
            // Neither candidate exists: the folder is reported once, by longest key.
            missing: `${base}/${MISSING_FOLDER}/gone%20file.png?v=1`,
            pdf: `${base}/${PDF_KEY}`,
          },
          variations: null,
        },
      ],
    });
    const objects: Record<string, StoredObjectInfo> = {
      [LOGO_KEY]: { size: 100, contentType: 'image/png', etag: '"1"' },
      [SHARED_KEY]: { size: 200, contentType: 'image/png', etag: '"2"' },
      [SPACE_KEY]: { size: 300, contentType: 'image/png', etag: '"3"' },
      [PDF_KEY]: { size: 400, contentType: 'application/pdf', etag: '"4"' },
    };
    const storage: LegacyFilesStorage = {
      head: jest.fn(async (key: string) => objects[key] ?? null),
    };

    const report = await new LegacyFilesService(prisma, storage).backfill({
      baseUrls: [`${base}/`, extra],
      apply: false,
    });

    expect(report).toEqual({
      projects: 2,
      keys: 4,
      references: 5,
      bytes: 1000,
      sharedKeys: [{ key: SHARED_KEY, projects: 2 }],
      missingKeys: [`${MISSING_FOLDER}/gone%20file.png?v=1`],
      nonImageKeys: [PDF_KEY],
      registered: 0,
    });
    expect(createMany).not.toHaveBeenCalled();
  });

  it('registers existing legacy rows idempotently when apply is true', async () => {
    const base = 'https://assets.example.com';
    const objects: Record<string, StoredObjectInfo> = {
      [LOGO_KEY]: { size: 128, contentType: 'image/png', etag: '"1"' },
      [SHARED_KEY]: { size: 256, contentType: 'image/png', etag: '"2"' },
    };
    const storage: LegacyFilesStorage = {
      head: jest.fn(async (key: string) => objects[key] ?? null),
    };
    const inserted = new Set<string>();
    const createMany = jest.fn(async ({ data }: { data: { projectId: string; key: string }[] }) => {
      let count = 0;
      for (const row of data) {
        const id = `${row.projectId}:${row.key}`;
        if (!inserted.has(id)) {
          inserted.add(id);
          count++;
        }
      }
      return { count };
    });
    const prisma = {
      project: {
        findMany: jest.fn(async ({ where }: { where: { AND: unknown[] } }) => {
          const hasCursor = where.AND.some(
            (clause) => typeof clause === 'object' && clause !== null && 'id' in clause,
          );
          if (hasCursor) {
            return [];
          }
          return [
            { id: 'p-1', logoUrl: `${base}/${LOGO_KEY}` },
            { id: 'p-2', logoUrl: `${base}/${SHARED_KEY}` },
          ];
        }),
      },
      theme: {
        findMany: jest.fn(async () => [
          {
            id: 't-1',
            projectId: 'p-1',
            settings: { img: `${base}/${SHARED_KEY}` },
            variations: null,
          },
        ]),
      },
      content: { findMany: jest.fn(async () => []) },
      version: { findMany: jest.fn(async () => []) },
      step: { findMany: jest.fn(async () => []) },
      versionOnLocalization: { findMany: jest.fn(async () => []) },
      file: { createMany },
    } as unknown as LegacyFilesPrisma;

    const service = new LegacyFilesService(prisma, storage);

    const first = await service.backfill({ baseUrls: [base], apply: true });
    expect(first.references).toBe(3);
    expect(first.registered).toBe(3);
    expect(createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          projectId: 'p-1',
          key: LOGO_KEY,
          legacy: true,
          status: FileStatus.UPLOADED,
          size: 128,
        }),
        expect.objectContaining({ projectId: 'p-1', key: SHARED_KEY, legacy: true }),
        expect.objectContaining({ projectId: 'p-2', key: SHARED_KEY, legacy: true }),
      ]),
      skipDuplicates: true,
    });

    // Re-running is idempotent: all rows already exist so registered is 0.
    const second = await service.backfill({ baseUrls: [base], apply: true });
    expect(second.references).toBe(3);
    expect(second.registered).toBe(0);
  });

  it('tracks a shared file referenced directly by one project and via quoted CSS by another', async () => {
    const base = 'https://assets.example.com';
    const cssKey = '66666666-6666-4666-8666-666666666666/team photo (1).png';
    const { prisma, createdRows } = createMockPrisma({
      projects: [{ id: 'p-a', logoUrl: `${base}/${cssKey}` }],
      themes: [
        {
          id: 't-b',
          projectId: 'p-b',
          settings: { customCss: `background: url("${base}/${cssKey}");` },
          variations: null,
        },
      ],
    });
    const storage: LegacyFilesStorage = {
      head: jest.fn(async (key: string) =>
        key === cssKey ? { size: 512, contentType: 'image/png', etag: '"css"' } : null,
      ),
    };

    const report = await new LegacyFilesService(prisma, storage).backfill({
      baseUrls: [base],
      apply: true,
    });

    expect(report).toEqual({
      projects: 2,
      keys: 1,
      references: 2,
      bytes: 512,
      sharedKeys: [{ key: cssKey, projects: 2 }],
      missingKeys: [],
      nonImageKeys: [],
      registered: 2,
    });
    expect(createdRows.map((row) => `${row.projectId}:${row.key}`).sort()).toEqual([
      `p-a:${cssKey}`,
      `p-b:${cssKey}`,
    ]);
  });
});
