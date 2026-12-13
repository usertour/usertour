import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { INestApplication } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from 'nestjs-prisma';
import request from 'supertest';

import { StorageService } from '@/modules/storage/services/storage.service';

import { gqlData, graphql } from '../auth';
import { createTestApp } from '../create-test-app';
import { buildProject } from '../factories';
import { buildAuthorizedUser, teardownProject } from './_support';

/**
 * Functional e2e for project file uploads on the local-disk driver — the
 * whole path a browser takes: createFileUpload, PUT to the upload URL,
 * completeFileUpload, then GET of the public URL. Storage is a temp
 * directory, whatever this machine's storage env says. Role rules are
 * covered by permission.e2e-spec; the S3 driver by its own specs.
 */
describe('GraphQL files (e2e, local storage)', () => {
  const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(32, 7),
  ]);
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
  let root: string;
  let projectId: string;
  let token: string;
  const userIds: string[] = [];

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
    const storage = new StorageService({
      get: () => ({
        type: 'local',
        typeForced: true,
        publicUrl: '',
        legacyBackfill: 'off',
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
      await teardownProject(prisma, projectId);
      if (userIds.length) {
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
});
