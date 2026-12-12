import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'nestjs-prisma';
import sharp from 'sharp';
import { StorageDriver } from '@/modules/file-storage/drivers/storage-driver';
import { ContentService } from '@/modules/content/services/content.service';
import { FileCleanupService } from '@/modules/file/services/file-cleanup.service';
import { ProjectPurgeService } from '@/modules/projects/services/project-purge.service';
import { graphql, gqlData, gqlErrorCode } from '../auth';
import { createTestApp } from '../create-test-app';
import { buildProject, buildEnvironment, buildLocalization } from '../factories';
import { buildAuthorizedUser, teardownProject } from './_support';

describe('Managed file uploads (GraphQL and PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let projectId: string;
  type Member = Awaited<ReturnType<typeof buildAuthorizedUser>>;
  let owner: Member;
  let editor: Member;
  let viewer: Member;
  let png: Buffer;
  const driver = {
    signUpload: jest.fn(async (key: string) => `https://upload.example/${key}`),
    stat: jest.fn(),
    read: jest.fn(),
    copy: jest.fn(),
    deleteFile: jest.fn().mockResolvedValue(undefined),
    deleteFolder: jest.fn(),
  };
  const create = (token: string, changes: Record<string, unknown> = {}) =>
    graphql(app, {
      token,
      query:
        'mutation ($data: CreateFileUploadInput!) { createFileUpload(data:$data) { id signedUrl } }',
      variables: {
        data: {
          purpose: 'CONTENT_IMAGE',
          projectId,
          fileName: 'local image.png',
          mimeType: 'image/png',
          size: png.length,
          ...changes,
        },
      },
    });
  const complete = (token: string, fileId: string) =>
    graphql(app, {
      token,
      query: 'mutation ($fileId:String!) { completeFileUpload(fileId:$fileId) { id url } }',
      variables: { fileId },
    });
  const pending = async (member: Member, changes: Record<string, unknown> = {}) =>
    gqlData(await create(member.token, changes)).createFileUpload;
  beforeAll(async () => {
    png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#eedd00' } })
      .png()
      .toBuffer();
    app = await createTestApp(
      (b) => b.overrideProvider(StorageDriver).useValue(driver),
      async (instance) => {
        instance.get(ConfigService).set('aws.s3', {
          managedUploadsEnabled: true,
          region: 'us-east-1',
          bucket: 'test',
          accessKeyId: 'test',
          secretAccessKey: 'test',
          domain: 'https://cdn.example/images/',
        });
      },
    );
    prisma = app.get(PrismaService);
    projectId = (await buildProject(prisma)).id;
    owner = await buildAuthorizedUser(prisma, app, { projectId, role: 'OWNER' });
    editor = await buildAuthorizedUser(prisma, app, { projectId, role: 'EDITOR' });
    viewer = await buildAuthorizedUser(prisma, app, { projectId, role: 'VIEWER' });
  });
  beforeEach(() => {
    jest.clearAllMocks();
    driver.stat.mockResolvedValue({ size: png.length, etag: '"first"' });
    driver.read.mockResolvedValue(png);
  });
  afterAll(async () => {
    if (prisma) {
      await teardownProject(prisma, projectId);
      for (const member of [owner, editor, viewer]) {
        if (member) await prisma.user.deleteMany({ where: { id: member.user.id } });
      }
    }
    await app?.close();
  });

  it('announces the upload mode without exposing signing credentials', async () => {
    const config = app.get(ConfigService);
    const original = config.get('aws.s3');
    const mode = async () =>
      gqlData(await graphql(app, { query: 'query { globalConfig { imageUploadMode } }' }))
        .globalConfig.imageUploadMode;
    try {
      expect(await mode()).toBe('managed');
      config.set('aws.s3', { bucket: 'partial' });
      expect(await mode()).toBe('legacy');
      config.set('aws.s3', {});
      expect(await mode()).toBe('inline');
    } finally {
      config.set('aws.s3', original);
    }
  });

  it('requires a signed-in user and checks ownership, purpose and size before signing', async () => {
    expect((await create('')).body.errors).toBeDefined();
    expect(gqlErrorCode(await create(viewer.token))).toBe('E0013');
    expect(gqlErrorCode(await create(editor.token, { purpose: 'PROJECT_LOGO' }))).toBe('E0013');
    expect(
      gqlErrorCode(await create(owner.token, { purpose: 'PROJECT_LOGO', size: 1048577 })),
    ).toBe('E0079');
    expect(gqlErrorCode(await create(owner.token, { projectId: null }))).toBe('E0079');
    expect(gqlErrorCode(await create(owner.token, { purpose: 'USER_AVATAR' }))).toBe('E0079');
    expect(driver.signUpload).not.toHaveBeenCalled();
  });

  it('confirms the inspected object exactly once across concurrent calls and retries', async () => {
    const { id, signedUrl } = await pending(editor);
    const source = `temporary/projects/${projectId}/${id}/upload`;
    const path = `projects/${projectId}/${id}/image.png`;
    expect(signedUrl).toBe(`https://upload.example/${source}`);
    expect(driver.signUpload).toHaveBeenCalledWith(source, 600, png.length);
    const file = await prisma.file.findUniqueOrThrow({ where: { id } });
    expect(file).toMatchObject({
      projectId,
      userId: null,
      createdById: editor.user.id,
      status: 'PENDING',
      path,
    });
    expect(file.expiresAt.getTime() - file.createdAt.getTime()).toBeCloseTo(86400000, -4);
    expect(gqlErrorCode(await complete(owner.token, id))).toBe('E0080');
    expect(driver.stat).not.toHaveBeenCalled();
    const responses = await Promise.all([complete(editor.token, id), complete(editor.token, id)]);
    responses.push(await complete(editor.token, id));
    for (const res of responses) {
      expect(gqlData(res).completeFileUpload).toEqual({
        id,
        url: `https://cdn.example/images/${path}`,
      });
    }
    expect(driver.copy).toHaveBeenCalledTimes(1);
    expect(driver.deleteFile).toHaveBeenCalledTimes(1);
    expect(driver.copy).toHaveBeenCalledWith(source, path, '"first"', 'image/png');
    expect(await prisma.file.findUnique({ where: { id } })).toMatchObject({
      status: 'UPLOADED',
      expiresAt: null,
    });
    await prisma.file.update({ where: { id }, data: { deletedAt: new Date() } });
    expect(gqlErrorCode(await complete(editor.token, id))).toBe('E0080');
  });

  it('rejects a mismatched size or image and keeps the pending row on a storage error', async () => {
    const { id } = await pending(owner);
    driver.stat.mockResolvedValueOnce({ size: png.length + 1, etag: '"other"' });
    expect(gqlErrorCode(await complete(owner.token, id))).toBe('E0079');
    expect(driver.read).not.toHaveBeenCalled();
    driver.read.mockResolvedValueOnce(Buffer.alloc(png.length));
    expect(gqlErrorCode(await complete(owner.token, id))).toBe('E0079');
    expect(driver.copy).not.toHaveBeenCalled();
    driver.copy.mockRejectedValueOnce(new Error('offline'));
    expect(gqlErrorCode(await complete(owner.token, id))).toBe('E0081');
    expect(driver.deleteFile).not.toHaveBeenCalled();
    expect((await prisma.file.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    expect(gqlData(await complete(owner.token, id)).completeFileUpload.id).toBe(id);
  });

  it('rejects a role downgrade between verification and promotion', async () => {
    const { id } = await pending(editor, { purpose: 'THEME_IMAGE' });
    const where = { projectId, userId: editor.user.id };
    driver.read.mockImplementationOnce(async () => {
      await prisma.userOnProject.updateMany({ where, data: { role: 'VIEWER' } });
      return png;
    });
    try {
      expect(gqlErrorCode(await complete(editor.token, id))).toBe('E0013');
      expect(driver.copy).not.toHaveBeenCalled();
    } finally {
      await prisma.userOnProject.updateMany({ where, data: { role: 'EDITOR' } });
    }
  });

  it('expires both possible objects of an unfinished upload and leaves the rest alone', async () => {
    const { id } = await pending(owner);
    await prisma.file.update({ where: { id }, data: { expiresAt: new Date(0) } });
    expect(gqlErrorCode(await complete(owner.token, id))).toBe('E0080');
    await app.get(FileCleanupService).expirePending();
    expect(driver.deleteFolder.mock.calls).toEqual([
      [`temporary/projects/${projectId}/${id}/`],
      [`projects/${projectId}/${id}/`],
    ]);
    expect(await prisma.file.findUnique({ where: { id } })).toBeNull();
  });

  it('checks managed URLs on writes and carries IDs through translations, copies and URL-only edits', async () => {
    const { id } = await pending(owner);
    const { id: environmentId } = await buildEnvironment(prisma, { projectId });
    const createDraft = (url: string) =>
      graphql(app, {
        token: owner.token,
        query:
          'mutation ($data: ContentInput!) { createContent(data: $data) { id editedVersionId } }',
        variables: {
          data: {
            name: 'Image test',
            type: 'announcement',
            environmentId,
            data: { introContent: [{ element: { type: 'image', url } }] },
          },
        },
      });
    const url = `https://cdn.example/images/projects/${projectId}/${id}/image.png`;
    expect(gqlErrorCode(await createDraft(url))).toBe('E0082');
    expect(gqlData(await complete(owner.token, id)).completeFileUpload.url).toBe(url);
    const draft = gqlData(await createDraft(url)).createContent;
    const versionId = draft.editedVersionId;
    const read = async (id: string) =>
      (await prisma.version.findUniqueOrThrow({ where: { id } })).data;
    const stored = { introContent: [{ element: { type: 'image', url, fileId: id } }] };
    expect(await read(versionId)).toEqual(stored);
    const write = (image: Record<string, unknown>) =>
      graphql(app, {
        token: owner.token,
        query:
          'mutation ($data: VersionUpdateInput!) { updateContentVersion(data: $data) { id data } }',
        variables: {
          data: {
            versionId,
            content: { data: { introContent: [{ element: { type: 'image', ...image } }] } },
          },
        },
      });

    const content = app.get(ContentService);
    const otherProject = await buildProject(prisma);
    try {
      const other = await buildEnvironment(prisma, { projectId: otherProject.id });
      await expect(
        content.createContent({
          environmentId: other.id,
          type: 'announcement',
          data: { introContent: [{ element: { type: 'image', url } }] },
        }),
      ).rejects.toMatchObject({ code: 'E0082' });
    } finally {
      await teardownProject(prisma, otherProject.id);
    }
    const locale = await buildLocalization(prisma, { projectId });
    await content.saveVersionLocalization(versionId, locale.id, () => ({
      localized: { introContent: [{ element: { type: 'image', url } }] },
    }));
    const copy = await content.duplicateContent(draft.id, 'Image copy');
    const copyVersion = await prisma.version.findFirstOrThrow({ where: { contentId: copy.id } });
    expect(copyVersion.data).toEqual(stored);
    const translation = await prisma.versionOnLocalization.findFirstOrThrow({
      where: { versionId: copyVersion.id },
    });
    expect(translation.localized).toEqual(stored);

    for (const image of [
      { url, fileId: 'wrong' },
      { url: 'blob:https://app.test/tmp' },
      { url: `${url}?bypass` },
      { url: url.replace('/projects/', '/temporary/projects/') },
    ]) {
      expect(gqlErrorCode(await write(image))).toBe('E0082');
    }
    expect(await read(versionId)).toEqual(stored);
    await prisma.file.update({ where: { id }, data: { deletedAt: new Date() } });
    expect(gqlErrorCode(await createDraft(url))).toBe('E0082');
    gqlData(await write({ url, alt: 'Edited' }));
    expect(await read(versionId)).toEqual({
      introContent: [{ element: { type: 'image', url, alt: 'Edited', fileId: id } }],
    });
    const external = 'https://example.org/photo.png';
    gqlData(await write({ url: external, fileId: id }));
    expect(await read(versionId)).toEqual({
      introContent: [{ element: { type: 'image', url: external } }],
    });
    expect(gqlErrorCode(await write({ url }))).toBe('E0082');
  });

  it('blocks new uploads and confirmations after deletion and retries purge before dropping rows', async () => {
    const avatar = await pending(viewer, { purpose: 'USER_AVATAR', projectId: null });
    const personal = gqlData(await complete(viewer.token, avatar.id)).completeFileUpload;
    expect(personal.url).toContain(`/users/${viewer.user.id}/`);
    const { id } = await pending(owner);
    const purge = app.get(ProjectPurgeService);
    driver.read.mockImplementationOnce(async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86400000) },
      });
      return png;
    });
    expect(gqlErrorCode(await complete(owner.token, id))).toBe('E0013');
    expect(driver.copy).toHaveBeenCalledTimes(1); // Only the personal avatar.
    expect(gqlErrorCode(await create(owner.token))).toBe('E0013');
    expect(gqlErrorCode(await complete(owner.token, id))).toBe('E0013');
    await purge.purgeProject(projectId);
    expect(driver.deleteFolder).not.toHaveBeenCalled();
    await prisma.project.update({ where: { id: projectId }, data: { purgeAfter: new Date(0) } });
    driver.deleteFolder.mockRejectedValueOnce(new Error('access denied'));
    await expect(purge.purgeProject(projectId)).rejects.toThrow('access denied');
    expect(await prisma.file.findUnique({ where: { id } })).not.toBeNull();
    await purge.purgeProject(projectId);
    expect(driver.deleteFolder.mock.calls.slice(-2)).toEqual([
      [`temporary/projects/${projectId}/`],
      [`projects/${projectId}/`],
    ]);
    expect(await prisma.file.count({ where: { projectId } })).toBe(0);
    expect(await prisma.file.findUnique({ where: { id: avatar.id } })).toMatchObject({
      userId: viewer.user.id,
      projectId: null,
    });
  });
});
