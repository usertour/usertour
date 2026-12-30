import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileStatus } from '@prisma/client';
import { TEMPLATE_IMAGE_URLS } from '@usertour/constants';
import { FilePurpose } from '@usertour/types';
import { PrismaService } from 'nestjs-prisma';
import sharp from 'sharp';
import request from 'supertest';

import { FileCleanupService } from '@/modules/files/services/file-cleanup.service';
import { LegacyFilesService } from '@/modules/files/services/legacy-files.service';
import { ProjectPurgeService } from '@/modules/projects/services/project-purge.service';
import { StorageService } from '@/modules/storage/services/storage.service';

import { gqlData, graphql } from '../auth';
import { createTestApp } from '../create-test-app';
import {
  buildMembership,
  buildEnvironment,
  buildLocalization,
  buildProject,
  buildStep,
  buildTheme,
  buildVersion,
  buildContent,
} from '../factories';
import { buildAuthorizedUser, teardownProject } from './_support';

/**
 * Functional e2e for project and user file uploads on the local-disk driver — the
 * whole path a browser takes: createFileUpload, PUT to the upload URL,
 * completeFileUpload, then GET of the public URL. Storage is a temp
 * directory, whatever this machine's storage env says. Role rules are
 * covered by permission.e2e-spec; the S3 driver by its own specs.
 */
describe('GraphQL files (e2e, local storage)', () => {
  const PNG = Buffer.alloc(40, 7);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(PNG);
  PNG.write('IHDR', 12, 'latin1');
  PNG.writeUInt32BE(16, 16);
  PNG.writeUInt32BE(16, 20);
  const SVG = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><circle r="1"/></svg>',
  );
  const CREATE = `mutation ($data: CreateFileUploadInput!) {
    createFileUpload(data: $data) { fileId uploadUrl }
  }`;
  const COMPLETE = `mutation ($fileId: String!) {
    completeFileUpload(fileId: $fileId) { id url }
  }`;

  let app: INestApplication;
  let prisma: PrismaService;
  let storage: StorageService;
  let root: string;
  let projectId: string;
  let token: string;
  const userIds: string[] = [];
  const purgedProjectIds: string[] = [];

  /** The upload URL's path and query: its origin is whatever this server resolves itself to. */
  const pathOf = (url: string) => {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  };

  const createUpload = async (contentType: string, size: number) => {
    const res = await graphql(app, {
      token,
      query: CREATE,
      variables: { data: { projectId, purpose: 'CONTENT_IMAGE', contentType, size } },
    });
    return gqlData(res).createFileUpload as { fileId: string; uploadUrl: string };
  };

  const put = (url: string, body: Buffer, contentType = 'application/octet-stream') =>
    request(app.getHttpServer()).put(pathOf(url)).set('Content-Type', contentType).send(body);

  const complete = async (fileId: string) =>
    gqlData(await graphql(app, { token, query: COMPLETE, variables: { fileId } }))
      .completeFileUpload as { id: string; url: string };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'usertour-files-e2e-'));
    storage = new StorageService({
      get: () => ({
        type: 'local',
        typeForced: true,
        publicUrl: '',
        legacyPublicUrls: [],
        localPath: root,
        s3: {
          region: '',
          endpoint: '',
          accessKeyId: '',
          secretAccessKey: '',
          bucket: '',
          forcePathStyle: false,
          presignedUrlBase: '',
        },
      }),
    } as unknown as ConfigService);
    await storage.onModuleInit();
    app = await createTestApp((builder) =>
      builder.overrideProvider(StorageService).useValue(storage),
    );
    prisma = app.get(PrismaService);

    const project = await buildProject(prisma, { name: 'gql-files' });
    projectId = project.id;
    const owner = await buildAuthorizedUser(prisma, app, { projectId, role: 'OWNER' });
    token = owner.token;
    userIds.push(owner.user.id);
  }, 60000);

  afterAll(async () => {
    if (prisma) {
      for (const id of [projectId, ...purgedProjectIds]) {
        await teardownProject(prisma, id);
      }
      if (userIds.length) {
        await prisma.file.deleteMany({ where: { userId: { in: userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    }
    await app?.close();
    await rm(root, { recursive: true, force: true });
  });

  it('reports uploads as enabled', async () => {
    const res = await graphql(app, { query: 'query { globalConfig { fileUploadEnabled } }' });
    expect(gqlData(res).globalConfig.fileUploadEnabled).toBe(true);
  });

  it('uploads, publishes and serves an image', async () => {
    const { fileId, uploadUrl } = await createUpload('image/png', PNG.length);
    expect(new URL(uploadUrl).pathname).toBe(`/api/files/upload/${fileId}`);

    await put(uploadUrl, PNG).expect(200);
    const { id, url } = await complete(fileId);

    expect(id).toBe(fileId);
    expect(new URL(url).pathname).toBe(`/api/files/projects/${projectId}/${fileId}.png`);
    const served = await request(app.getHttpServer())
      .get(pathOf(url))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(served.body).toEqual(PNG);
    expect(served.headers).toMatchObject({
      'content-type': 'image/png',
      'cache-control': 'public, max-age=31536000, immutable, s-maxage=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cross-origin-resource-policy': 'cross-origin',
    });
    expect(served.headers['content-disposition']).toBeUndefined();
    // Published: the upload URL is spent, and the pending object is gone.
    await put(uploadUrl, PNG).expect(403);
    expect(await readdir(join(root, 'pending'))).toEqual([]);
  });

  it('serves SVGs sanitized and as attachments', async () => {
    const { fileId, uploadUrl } = await createUpload('image/svg+xml', SVG.length);
    await put(uploadUrl, SVG).expect(200);
    const { url } = await complete(fileId);

    const served = await request(app.getHttpServer()).get(pathOf(url)).buffer(true).expect(200);
    expect(served.headers['content-type']).toBe('image/svg+xml');
    expect(served.headers['content-disposition']).toBe('attachment');
    expect(served.text ?? String(served.body)).not.toContain('onload');
  });

  it('accepts only the declared, inert upload', async () => {
    const { uploadUrl } = await createUpload('image/png', PNG.length);
    const forged = new URL(uploadUrl);
    forged.searchParams.set('token', `${forged.searchParams.get('token')}x`);

    await put(uploadUrl, PNG, 'image/png').expect(415);
    await put(forged.toString(), PNG).expect(403);
    await put(uploadUrl, Buffer.concat([PNG, PNG])).expect(400);
    await put(uploadUrl, PNG).expect(200);
  });

  it('never serves anything but published images', async () => {
    const { fileId, uploadUrl } = await createUpload('image/png', PNG.length);
    await put(uploadUrl, PNG).expect(200);
    const server = app.getHttpServer();

    await request(server).get(`/api/files/pending/${fileId}`).expect(404);
    await request(server).get(`/api/files/projects/${projectId}/${fileId}.png`).expect(404);
    await request(server).get(`/api/files/projects/${projectId}/${fileId}`).expect(404);
    await request(server).get(`/api/files/projects/${projectId}/${fileId}.html`).expect(404);
    await request(server).get(`/api/files/projects/..%2Fpending/${fileId}.png`).expect(404);
  });

  describe('user files', () => {
    const start = async (size: number, auth = token, overrides = {}) =>
      graphql(app, {
        token: auth,
        query:
          'mutation ($data: CreateUserFileUploadInput!) { createUserFileUpload(data: $data) { fileId uploadUrl } }',
        variables: {
          data: { purpose: 'PROFILE_AVATAR', contentType: 'image/png', size, ...overrides },
        },
      });
    const upload = async (image: Buffer, auth = token) => {
      const target = gqlData(await start(image.length, auth)).createUserFileUpload;
      await put(target.uploadUrl, image).expect(200);
      return target.fileId as string;
    };
    const finish = (fileId: string, auth = token) =>
      graphql(app, {
        token: auth,
        query:
          'mutation ($id: String!) { completeUserFileUpload(fileId: $id) { id url user { id uploadedAvatarUrl } } }',
        variables: { id: fileId },
      });
    const remove = (auth = token) =>
      graphql(app, {
        token: auth,
        query: 'mutation { removeUserFile(purpose: PROFILE_AVATAR) { id uploadedAvatarUrl } }',
      });
    const crop = (width = 512, height = width) =>
      sharp({ create: { width, height, channels: 4, background: '#ffc2ff' } })
        .png()
        .withMetadata()
        .toBuffer();

    it('keeps user and project purposes separate and derives the owner from authentication', async () => {
      for (const overrides of [
        { purpose: 'PROJECT_LOGO' },
        { userId: userIds[0] },
        { projectId },
        { contentType: 'image/jpeg' },
      ]) {
        expect((await start(PNG.length, token, overrides)).body.errors).toBeDefined();
      }
      const projectUpload = await graphql(app, {
        token,
        query: CREATE,
        variables: {
          data: {
            projectId,
            purpose: 'PROFILE_AVATAR',
            contentType: 'image/png',
            size: PNG.length,
          },
        },
      });
      expect(projectUpload.body.errors).toBeDefined();
      const removal = await graphql(app, {
        token,
        query: 'mutation { removeUserFile(purpose: PROJECT_LOGO) { id } }',
      });
      expect(removal.body.errors).toBeDefined();
      expect(await prisma.file.count({ where: { userId: userIds[0] } })).toBe(0);
    });

    it('replaces and removes only the requested purpose', async () => {
      const id = randomUUID();
      const key = `users/${userIds[0]}/${id}.webp`;
      await prisma.file.create({
        data: {
          id,
          userId: userIds[0],
          purpose: 'OTHER',
          key,
          mimeType: 'image/webp',
          size: 10,
          status: FileStatus.UPLOADED,
        },
      });
      try {
        expect((await finish(id)).body.errors).toBeDefined();
        const photo = gqlData(await finish(await upload(await crop()))).completeUserFileUpload;
        expect(photo.user.uploadedAvatarUrl).toBe(photo.url);
        expect(gqlData(await remove()).removeUserFile.uploadedAvatarUrl).toBeNull();
        expect(await prisma.file.findUnique({ where: { id } })).toMatchObject({
          key,
          status: FileStatus.UPLOADED,
        });
      } finally {
        await prisma.file.deleteMany({ where: { id } });
      }
    });

    it('cleans interrupted user uploads before their published key was recorded', async () => {
      const id = await upload(await crop());
      const key = `users/${userIds[0]}/${id}.webp`;
      await storage.write(key, PNG, { contentType: 'image/webp' });
      await prisma.file.update({
        where: { id },
        data: {
          status: FileStatus.PROCESSING,
          createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
        },
      });
      await app.get(FileCleanupService).cleanAbandonedUploads();
      expect(await storage.head(key)).toBeNull();
      expect(await storage.head(`pending/${id}`)).toBeNull();
      expect(await prisma.file.findUnique({ where: { id } })).toBeNull();
    });

    it('publishes only a metadata-free WebP, shares it across projects and removes old objects', async () => {
      const other = await buildProject(prisma, { name: 'avatar-second-project' });
      purgedProjectIds.push(other.id);
      await buildMembership(prisma, {
        projectId: other.id,
        userId: userIds[0],
        role: 'OWNER',
        actived: false,
      });
      const image = await crop();
      const id = await upload(image);
      const first = gqlData(await finish(id)).completeUserFileUpload;
      expect(first.id).toBe(id);
      expect(first.user.uploadedAvatarUrl).toBe(first.url);
      const path = pathOf(first.url);
      expect(path).toBe(`/api/files/users/${userIds[0]}/${id}.webp`);
      expect(gqlData(await finish(id)).completeUserFileUpload).toEqual(first);
      const key = path.slice('/api/files/'.length);
      const saved = await storage.read(key);
      expect(await sharp(saved!.body).metadata()).toMatchObject({
        width: 256,
        height: 256,
        format: 'webp',
      });
      expect((await sharp(saved!.body).metadata()).exif).toBeUndefined();
      expect(await storage.head(`pending/${id}`)).toBeNull();
      await request(app.getHttpServer()).get(path).expect('Content-Type', 'image/webp').expect(200);
      const member = gqlData(
        await graphql(app, {
          token,
          query:
            'query ($p: String!) { getTeamMembers(projectId: $p) { user { uploadedAvatarUrl } } }',
          variables: { p: other.id },
        }),
      ).getTeamMembers[0].user;
      expect(pathOf(member.uploadedAvatarUrl)).toBe(path);
      await prisma.project.update({ where: { id: other.id }, data: { deletedAt: new Date() } });
      await app.get(ProjectPurgeService).purgeProject(other.id);
      expect(await prisma.project.findUnique({ where: { id: other.id } })).toBeNull();
      expect(await storage.head(key)).not.toBeNull();

      const invalid = await upload(SVG);
      expect((await finish(invalid)).body.errors).toBeDefined();
      const me = gqlData(
        await graphql(app, { token, query: 'query { me { uploadedAvatarUrl } }' }),
      ).me;
      expect(pathOf(me.uploadedAvatarUrl)).toBe(path);
      const second = gqlData(await finish(await upload(image))).completeUserFileUpload;
      expect(pathOf(second.url)).not.toBe(path);
      await request(app.getHttpServer()).get(path).expect(404);
      expect(gqlData(await remove()).removeUserFile.uploadedAvatarUrl).toBeNull();
      await request(app.getHttpServer()).get(pathOf(second.url)).expect(404);
      expect(await prisma.file.count({ where: { userId: userIds[0] } })).toBe(0);
    });

    it('isolates avatar uploads by account, including viewers, and rejects project upload IDs', async () => {
      const viewer = await buildAuthorizedUser(prisma, app, { projectId, role: 'VIEWER' });
      userIds.push(viewer.user.id);
      const id = await upload(await crop(), viewer.token);
      expect((await finish(id)).body.errors).toBeDefined();
      const wrongScope = await graphql(app, { token, query: COMPLETE, variables: { fileId: id } });
      expect(wrongScope.body.errors).toBeDefined();
      const projectFile = await createUpload('image/png', PNG.length);
      expect((await finish(projectFile.fileId)).body.errors).toBeDefined();
      expect(gqlData(await finish(id, viewer.token)).completeUserFileUpload.user.id).toBe(
        viewer.user.id,
      );
      await remove();
      expect(await prisma.file.findUnique({ where: { id } })).toMatchObject({
        userId: viewer.user.id,
        projectId: null,
        status: FileStatus.UPLOADED,
      });
      await remove(viewer.token);
    });

    it('uses the stored UUID for all keys and for the response on mixed-case retries', async () => {
      const id = await upload(await crop());
      const photo = gqlData(await finish(id.toUpperCase())).completeUserFileUpload;
      expect(photo.id).toBe(id);
      expect(pathOf(photo.url)).toBe(`/api/files/users/${userIds[0]}/${id}.webp`);
      await request(app.getHttpServer()).get(pathOf(photo.url)).expect(200);
      expect(await storage.head(`pending/${id}`)).toBeNull();
      expect(gqlData(await finish(id.toUpperCase())).completeUserFileUpload).toEqual(photo);
      await remove();
    });

    it('recovers a committed avatar when the transaction acknowledgement is lost', async () => {
      const id = await upload(await crop());
      const transaction = prisma.$transaction.bind(prisma);
      const lostAck = jest.spyOn(prisma, '$transaction').mockImplementationOnce(async (run) => {
        await transaction(run);
        throw new Error('Lost commit acknowledgement');
      });
      try {
        const photo = gqlData(await finish(id)).completeUserFileUpload;
        expect(lostAck).toHaveBeenCalled();
        expect(photo.id).toBe(id);
        expect(photo.user.uploadedAvatarUrl).toBe(photo.url);
        await request(app.getHttpServer()).get(pathOf(photo.url)).expect(200);
        expect(await storage.head(`pending/${id}`)).toBeNull();
        expect(gqlData(await finish(id)).completeUserFileUpload).toEqual(photo);
      } finally {
        lostAck.mockRestore();
        await remove();
      }
    });

    it.each(['pending', 'published'])(
      'removes the other object even when %s deletion repeatedly fails',
      async (blocked) => {
        const id = await upload(await crop());
        const photo = gqlData(await finish(id)).completeUserFileUpload;
        const published = `users/${userIds[0]}/${id}.webp`;
        const pending = `pending/${id}`;
        // Simulate a pending copy left behind after a successful publish.
        await storage.write(pending, PNG, { contentType: 'application/octet-stream' });
        const blockedKey = blocked === 'published' ? published : pending;
        const otherKey = blocked === 'published' ? pending : published;
        const deleteObject = storage.delete.bind(storage);
        const failure = jest.spyOn(storage, 'delete').mockImplementation(async (key) => {
          if (key === blockedKey) throw new Error('Access denied');
          return deleteObject(key);
        });
        const cleanup = app.get(FileCleanupService);
        try {
          expect(gqlData(await remove()).removeUserFile.uploadedAvatarUrl).toBeNull();
          expect(await storage.head(otherKey)).toBeNull();
          await cleanup.cleanAbandonedUploads();
          expect(await storage.head(blockedKey)).not.toBeNull();
          expect(await prisma.file.findUnique({ where: { id } })).toMatchObject({
            status: FileStatus.DELETING,
          });
          if (blocked === 'pending') {
            await request(app.getHttpServer()).get(pathOf(photo.url)).expect(404);
          }
        } finally {
          failure.mockRestore();
        }
        await cleanup.cleanAbandonedUploads();
        expect(await storage.head(blockedKey)).toBeNull();
        expect(await prisma.file.findUnique({ where: { id } })).toBeNull();
      },
    );

    it('keeps a single current avatar across simultaneous saves and retries failed deletion', async () => {
      const image = await crop();
      const ids = await Promise.all([upload(image), upload(image)]);
      const responses = await Promise.all(ids.map((id) => finish(id)));
      for (const response of responses) {
        expect(gqlData(response).completeUserFileUpload.user.id).toBe(userIds[0]);
      }
      const where = { userId: userIds[0] };
      const files = await prisma.file.findMany({ where });
      expect(files).toHaveLength(1);
      expect(files[0].status).toBe(FileStatus.UPLOADED);
      expect(await storage.head(files[0].key)).not.toBeNull();
      const failedDelete = jest
        .spyOn(storage, 'delete')
        .mockRejectedValueOnce(new Error('storage unavailable'));
      try {
        expect(gqlData(await remove()).removeUserFile.uploadedAvatarUrl).toBeNull();
      } finally {
        failedDelete.mockRestore();
      }
      expect(await prisma.file.findFirst({ where })).toMatchObject({ status: FileStatus.DELETING });
      await app.get(FileCleanupService).cleanAbandonedUploads();
      expect(await storage.head(files[0].key)).toBeNull();
      expect(await prisma.file.count({ where })).toBe(0);
    });

    it('rejects oversized, malformed and non-square crops and unauthenticated changes', async () => {
      expect((await start(0)).body.errors).toBeDefined();
      expect((await start(5 * 1024 * 1024 + 1)).body.errors).toBeDefined();
      expect(
        (
          await graphql(app, {
            query: 'mutation { removeUserFile(purpose: PROFILE_AVATAR) { id } }',
          })
        ).body.errors,
      ).toBeDefined();
      for (const input of [PNG, await crop(10, 8), await crop(513)]) {
        const id = await upload(input);
        expect((await finish(id)).body.errors).toBeDefined();
        expect(await storage.head(`pending/${id}`)).toBeNull();
        expect(await prisma.file.findUnique({ where: { id } })).toBeNull();
      }
    });
  });

  describe('cleanup and purge', () => {
    const stored = async (key: string) => (await storage.head(key)) !== null;
    const store = (key: string) => storage.write(key, PNG, { contentType: 'image/png' });
    const addFile = (owner: string, key: string, legacy = false) =>
      prisma.file.create({
        data: {
          projectId: owner,
          key,
          purpose: legacy ? null : FilePurpose.CONTENT_IMAGE,
          legacy,
          mimeType: 'image/png',
          size: PNG.length,
          status: FileStatus.UPLOADED,
        },
      });
    /** A soft-deleted project, ready to purge. */
    const deletedProject = async (name: string) => {
      const project = await buildProject(prisma, { name });
      purgedProjectIds.push(project.id);
      await prisma.project.update({ where: { id: project.id }, data: { deletedAt: new Date() } });
      return project.id;
    };

    it('removes uploads abandoned for a day, and nothing else', async () => {
      const stale = await createUpload('image/png', PNG.length);
      await put(stale.uploadUrl, PNG).expect(200);
      // A request that died after publishing, before recording the key.
      const crashed = await createUpload('image/png', PNG.length);
      await prisma.file.update({
        where: { id: crashed.fileId },
        data: { status: FileStatus.PROCESSING },
      });
      await store(`projects/${projectId}/${crashed.fileId}.png`);
      const fresh = await createUpload('image/png', PNG.length);
      await put(fresh.uploadUrl, PNG).expect(200);
      const dayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await prisma.file.updateMany({
        where: { id: { in: [stale.fileId, crashed.fileId] } },
        data: { createdAt: dayAgo },
      });
      // Writes a crash cut short, and a published file's pending copy that
      // couldn't be deleted: no row leads to them.
      const crashedWrite = `projects/${projectId}/.${crashed.fileId}.png.${randomUUID()}.tmp`;
      const stalePartial = `pending/.${randomUUID()}.${randomUUID()}.tmp`;
      const freshPartial = `pending/.${randomUUID()}.${randomUUID()}.tmp`;
      const leftover = `pending/${randomUUID()}`;
      await store(leftover);
      for (const key of [crashedWrite, stalePartial, freshPartial]) {
        await writeFile(join(root, key), 'partial');
      }
      for (const key of [leftover, stalePartial]) {
        await utimes(join(root, key), dayAgo, dayAgo);
      }

      await app.get(FileCleanupService).cleanAbandonedUploads();

      expect(
        await prisma.file.count({ where: { id: { in: [stale.fileId, crashed.fileId] } } }),
      ).toBe(0);
      expect(await stored(`pending/${stale.fileId}`)).toBe(false);
      expect(await stored(`projects/${projectId}/${crashed.fileId}.png`)).toBe(false);
      expect(await prisma.file.count({ where: { id: fresh.fileId } })).toBe(1);
      expect(await stored(`pending/${fresh.fileId}`)).toBe(true);
      expect(await stored(leftover)).toBe(false);
      const left = [
        ...(await readdir(join(root, 'pending'))).map((name) => `pending/${name}`),
        ...(await readdir(join(root, 'projects', projectId))).map(
          (name) => `projects/${projectId}/${name}`,
        ),
      ];
      expect(left).toContain(freshPartial);
      expect(left).not.toContain(stalePartial);
      expect(left).not.toContain(crashedWrite);
    });

    it("deletes a purged project's files, but not a legacy file another project uses", async () => {
      const doomed = await deletedProject('gql-files-purged');
      const published = `projects/${doomed}/${randomUUID()}.png`;
      const pendingId = randomUUID();
      // Published before the request died: no row names it.
      const unrecorded = `projects/${doomed}/${pendingId}.png`;
      const ownLegacy = `${randomUUID()}/own.png`;
      const sharedLegacy = `${randomUUID()}/shared.png`;
      for (const key of [published, `pending/${pendingId}`, unrecorded, ownLegacy, sharedLegacy]) {
        await store(key);
      }
      // Its pending copy stayed: deleting it after publishing failed.
      const publishedLeftover = `pending/${(await addFile(doomed, published)).id}`;
      await store(publishedLeftover);
      // A write a crash cut short.
      await writeFile(
        join(root, `projects/${doomed}/.${randomUUID()}.png.${randomUUID()}.tmp`),
        '',
      );
      await prisma.file.create({
        data: {
          id: pendingId,
          projectId: doomed,
          key: `pending/${pendingId}`,
          purpose: FilePurpose.CONTENT_IMAGE,
          mimeType: 'image/png',
          size: PNG.length,
          status: FileStatus.PENDING,
        },
      });
      await addFile(doomed, ownLegacy, true);
      await addFile(doomed, sharedLegacy, true);
      await addFile(projectId, sharedLegacy, true);

      await app.get(ProjectPurgeService).purgeProject(doomed);

      expect(await prisma.project.findUnique({ where: { id: doomed } })).toBeNull();
      expect(await prisma.file.count({ where: { projectId: doomed } })).toBe(0);
      for (const key of [
        published,
        publishedLeftover,
        `pending/${pendingId}`,
        unrecorded,
        ownLegacy,
      ]) {
        expect({ key, stored: await stored(key) }).toEqual({ key, stored: false });
      }
      expect(await readdir(join(root, 'projects'))).not.toContain(doomed);
      expect(await stored(sharedLegacy)).toBe(true);
      expect(await prisma.file.count({ where: { projectId, key: sharedLegacy } })).toBe(1);
    });

    const legacyKey = (name: string) => `${randomUUID()}/${name}`;

    it('registers each legacy file once per project that uses it via manual backfill', async () => {
      const baseUrl = `https://legacy-${randomUUID()}.example.com`;
      const legacyFiles = new LegacyFilesService(prisma, storage);
      const logo = legacyKey('logo.png');
      const avatar = legacyKey('my avatar.png');
      const shared = legacyKey('shared.png');
      const missing = legacyKey('missing.png');
      const template = new URL(TEMPLATE_IMAGE_URLS.modalWelcome).pathname.slice(1);
      for (const key of [logo, avatar, shared, template]) {
        await store(key);
      }

      const first = await buildProject(prisma, {
        name: 'gql-files-legacy-1',
        logoUrl: `${baseUrl}/${logo}`,
      });
      const second = await buildProject(prisma, { name: 'gql-files-legacy-2' });
      purgedProjectIds.push(first.id, second.id);
      await buildTheme(prisma, {
        projectId: first.id,
        settings: { avatar: { url: `${baseUrl}/${avatar}` } },
      });
      const environment = await buildEnvironment(prisma, { projectId: first.id });
      const content = await buildContent(prisma, {
        projectId: first.id,
        environmentId: environment.id,
      });
      const version = await buildVersion(prisma, { contentId: content.id });
      const localization = await buildLocalization(prisma, { projectId: first.id });
      await prisma.versionOnLocalization.create({
        data: {
          versionId: version.id,
          localizationId: localization.id,
          localized: { image: `${baseUrl}/${shared}` },
          backup: {},
        },
      });
      const otherEnvironment = await buildEnvironment(prisma, { projectId: second.id });
      const otherContent = await buildContent(prisma, {
        projectId: second.id,
        environmentId: otherEnvironment.id,
      });
      const otherVersion = await buildVersion(prisma, { contentId: otherContent.id });
      await buildStep(prisma, {
        versionId: otherVersion.id,
        data: [
          { element: { type: 'image', url: `${baseUrl}/${shared}` } },
          { element: { type: 'image', url: `${baseUrl}/${missing}` } },
          { element: { type: 'image', url: `${baseUrl}/${template}` } },
        ],
      });
      const legacyRows = () =>
        prisma.file.findMany({
          where: { projectId: { in: [first.id, second.id] } },
          select: { projectId: true, key: true, legacy: true, status: true, size: true },
        });

      const report = await legacyFiles.backfill({ baseUrls: [baseUrl], apply: false });
      expect(report).toEqual(
        expect.objectContaining({
          projects: 2,
          keys: 3,
          references: 4,
          sharedKeys: [{ key: shared, projects: 2 }],
          missingKeys: [missing],
          registered: 0,
        }),
      );
      expect(await legacyRows()).toEqual([]);

      expect((await legacyFiles.backfill({ baseUrls: [baseUrl], apply: true })).registered).toBe(4);
      const row = (ownerId: string, key: string) => ({
        projectId: ownerId,
        key,
        legacy: true,
        status: FileStatus.UPLOADED,
        size: PNG.length,
      });
      const rows = await legacyRows();
      expect(rows).toHaveLength(4);
      expect(rows).toEqual(
        expect.arrayContaining([
          row(first.id, logo),
          row(first.id, avatar),
          row(first.id, shared),
          row(second.id, shared),
        ]),
      );
      // Rerunning keeps the rows it made.
      expect((await legacyFiles.backfill({ baseUrls: [baseUrl], apply: true })).registered).toBe(0);
    });

    it('leaves unregistered legacy objects untouched when a project is purged', async () => {
      const baseUrl = `https://legacy-${randomUUID()}.example.com`;
      const doomed = await deletedProject('gql-files-legacy-unregistered');
      const published = `projects/${doomed}/${randomUUID()}.png`;
      const unregisteredLegacy = legacyKey('unregistered.png');
      await store(published);
      await store(unregisteredLegacy);
      await addFile(doomed, published);
      await buildTheme(prisma, {
        projectId: doomed,
        settings: { images: [`${baseUrl}/${unregisteredLegacy}`] },
      });

      await app.get(ProjectPurgeService).purgeProject(doomed);

      expect(await prisma.project.findUnique({ where: { id: doomed } })).toBeNull();
      expect(await prisma.file.count({ where: { projectId: doomed } })).toBe(0);
      expect(await stored(published)).toBe(false);
      expect(await stored(unregisteredLegacy)).toBe(true);
    });
  });
});
