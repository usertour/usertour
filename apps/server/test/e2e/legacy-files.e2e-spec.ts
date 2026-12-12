import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'nestjs-prisma';
import { inventory, applyReviewed } from '@/modules/file/legacy/legacy-inventory';
import { FileCleanupService } from '@/modules/file/services/file-cleanup.service';
import { FileStorageService } from '@/modules/file-storage/services/file-storage.service';
import {
  buildContent,
  buildLocalization,
  buildProject,
  buildStep,
  buildTheme,
  buildUser,
  buildVersion,
} from './factories';
import { teardownProject } from './gql/_support';

describe('Legacy file inventory and project purge', () => {
  const db = new PrismaService();
  const domain = `https://cdn.example/${randomUUID()}`;
  const path = (name: string) => `${randomUUID()}/${name}.png`;
  const url = (key: string) => `${domain}/${key}`;
  const image = (key: string) => ({ type: 'image', url: url(key) });
  const logo = path('logo');
  const avatar = path('avatar');
  const history = path('history');
  const theme = path('theme');
  const unknown = path('unknown');
  const missing = path('missing');
  const shared = path('shared');
  const orphan = path('orphan');
  const keys = [logo, avatar, history, theme, unknown, shared, orphan];
  const metadata = { contentType: 'image/png', size: 55, etag: '"original"' };
  const driver = {
    async *list() {
      yield [logo, avatar, 'projects/p/f/image.png', 'other/test.jpg'];
      yield keys.slice(2);
    },
    stat: jest.fn().mockImplementation(async () => ({ ...metadata })),
    deleteLegacyFile: jest.fn(),
    deleteFolder: jest.fn(),
  };
  const storage = new FileStorageService(
    driver as never,
    new ConfigService({ aws: { s3: { domain, bucket: 'test', region: 'local' } } }),
  );
  const cleanup = new FileCleanupService(db, storage);
  let projectId: string;
  let secondId: string;
  let userId: string;
  beforeAll(async () => {
    userId = (await buildUser(db, { avatarUrl: url(avatar) })).id;
    projectId = (
      await buildProject(db, { logoUrl: url(logo), deletedAt: new Date(), purgeAfter: new Date() })
    ).id;
    secondId = (await buildProject(db, { logoUrl: url(shared) })).id;
    await buildTheme(db, {
      projectId,
      settings: { header: { imageUrl: url(theme) } },
      variations: [{ logoUrl: url(shared) }],
    });
    const content = await buildContent(db, { projectId, config: { imageUrl: url(history) } });
    const version = await buildVersion(db, {
      contentId: content.id,
      data: [image(history)],
      config: { iconUrl: url(missing) },
    });
    await buildStep(db, {
      versionId: version.id,
      data: [image(history), { link: url(unknown) }, image(shared)],
    });
    await buildVersion(db, { contentId: content.id, sequence: 1 });
    const locale = await buildLocalization(db, { projectId, deleted: true });
    await db.versionOnLocalization.create({
      data: {
        versionId: version.id,
        localizationId: locale.id,
        enabled: false,
        localized: { block: image(history) },
        backup: [image(history)],
      },
    });
  });

  afterAll(async () => {
    if (projectId) await teardownProject(db, projectId);
    if (secondId) await teardownProject(db, secondId);
    if (userId) await db.user.deleteMany({ where: { id: userId } });
    await db.legacyFileHold.deleteMany({ where: { path: { in: [...keys, missing] } } });
    await db.$disconnect();
  });

  it('inventories historical and soft-deleted references without any writes', async () => {
    const report = await inventory(db, storage);
    const byKey = new Map(report.items.map((entry) => [entry.path, entry]));
    expect(byKey.get(history)).toMatchObject({
      status: 'candidate',
      approved: false,
      owners: [{ type: 'project', id: projectId }],
      references: 5,
      sources: ['Content', 'Step', 'Version', 'VersionOnLocalization'],
    });
    expect(byKey.get(logo)).toMatchObject({ purpose: 'PROJECT_LOGO' });
    expect(byKey.get(avatar)).toMatchObject({
      purpose: 'USER_AVATAR',
      owners: [{ type: 'user', id: userId }],
    });
    expect(byKey.get(theme)).toMatchObject({ purpose: 'THEME_IMAGE' });
    expect(byKey.get(shared)?.status).toBe('shared');
    expect(byKey.get(unknown)?.status).toBe('ambiguous');
    expect(byKey.get(orphan)?.status).toBe('unreferenced');
    expect(byKey.get(missing)?.status).toBe('missing');
    expect(byKey.has('projects/p/f/image.png')).toBe(false);
    expect(await db.file.count({ where: { path: { in: keys } } })).toBe(0);
    expect(await db.legacyFileHold.count({ where: { path: { in: keys } } })).toBe(0);
    expect(driver.deleteLegacyFile).not.toHaveBeenCalled();
  });

  it('rejects stale, edited and cross-installation approvals without partial writes', async () => {
    const report = await inventory(db, storage);
    const item = report.items.find((entry) => entry.path === history)!;
    item.approved = true;
    report.items.find((entry) => entry.path === logo)!.approved = true;
    await expect(applyReviewed(db, storage, { ...report, storageId: 'other' })).rejects.toThrow(
      'configuration',
    );
    item.metadata.etag = '"outdated"';
    await expect(applyReviewed(db, storage, report)).rejects.toThrow('stale');
    item.metadata.etag = metadata.etag;
    item.owners[0].id = secondId;
    await expect(applyReviewed(db, storage, report)).rejects.toThrow('stale');
    item.owners[0].id = projectId;
    report.items.find((entry) => entry.path === shared)!.approved = true;
    await expect(applyReviewed(db, storage, report)).rejects.toThrow('stale');
    expect(await db.file.count({ where: { path: { in: keys } } })).toBe(0);
  });

  it('rechecks approvals, retries incomplete deletes and keeps shared evidence beyond the cascade', async () => {
    const report = await inventory(db, storage);
    for (const entry of report.items) {
      if ([avatar, history, logo, theme].includes(entry.path)) entry.approved = true;
    }
    expect(await applyReviewed(db, storage, report)).toBe(4);
    expect(await applyReviewed(db, storage, report)).toBe(0);
    expect(await db.file.findUnique({ where: { path: logo } })).toMatchObject({
      projectId,
      status: 'UPLOADED',
      createdById: null,
      legacyETag: metadata.etag,
    });
    expect((await db.project.findUnique({ where: { id: projectId } })).logoUrl).toBe(url(logo));
    expect(driver.deleteLegacyFile).not.toHaveBeenCalled();

    const different = new FileStorageService(
      driver as never,
      new ConfigService({ aws: { s3: { domain, bucket: 'different', region: 'local' } } }),
    );
    await expect(
      new FileCleanupService(db, different).purgeProjectFiles(projectId),
    ).rejects.toThrow('reconciliation');
    expect(driver.deleteLegacyFile).not.toHaveBeenCalled();

    // The second owner appeared after review. Another object was overwritten.
    await buildTheme(db, { projectId: secondId, settings: { imageUrl: url(history) } });
    driver.stat.mockImplementation(async (key) =>
      key === theme ? { ...metadata, etag: '"overwritten"' } : metadata,
    );
    await db.file.update({ where: { path: logo }, data: { deletedAt: new Date() } });
    driver.deleteLegacyFile.mockRejectedValueOnce(new Error('interrupted'));
    await expect(cleanup.purgeProjectFiles(projectId)).rejects.toThrow('interrupted');
    expect(await db.file.count({ where: { projectId } })).toBe(3);
    expect(driver.deleteFolder).not.toHaveBeenCalled();
    await cleanup.purgeProjectFiles(projectId);
    expect(driver.deleteLegacyFile.mock.calls).toEqual([
      [logo, metadata.etag],
      [logo, metadata.etag],
    ]);
    await teardownProject(db, projectId);
    const next = await inventory(db, storage);
    const byKey = new Map(next.items.map((entry) => [entry.path, entry]));
    expect(byKey.get(shared)).toMatchObject({ status: 'held', reason: 'unreviewed-at-purge' });
    expect(byKey.get(history)).toMatchObject({ status: 'held', reason: 'shared' });
    expect(byKey.get(theme)).toMatchObject({ status: 'held', reason: 'changed' });
    expect(byKey.get(avatar)).toMatchObject({
      status: 'tracked',
      owners: [{ type: 'user', id: userId }],
    });
    expect(byKey.get(orphan)?.status).toBe('unreferenced');
  });
});
