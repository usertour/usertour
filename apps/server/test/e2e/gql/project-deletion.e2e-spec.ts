import { ConfigService } from '@nestjs/config';
import { Capability } from '@usertour/types';
import { PrismaService } from 'nestjs-prisma';
import request from 'supertest';

import { EmailService } from '@/modules/common/services/email.service';
import { ProjectPurgeService } from '@/modules/projects/services/project-purge.service';

import { gqlData, gqlErrorCode, graphql, isPermissionDenied } from '../auth';
import {
  buildAccessToken,
  buildBizUser,
  buildEnvironment,
  buildEvent,
  buildProject,
} from '../factories';
import {
  WebSocketTestApp,
  connectExpectingError,
  connectWebSocketClient,
  createWebSocketTestApp,
} from '../web-socket/_support';
import { buildAuthorizedUser, teardownProject } from './_support';

/**
 * End to end OWNER project deletion: request a mailed code, delete, and check
 * every way back in is shut (dashboard, SDK, API key), that the owner can
 * start over with a new project, and that the purge removes the data
 * idempotently while leaving the user alone.
 */
describe('GraphQL project deletion (e2e)', () => {
  let harness: WebSocketTestApp;
  let prisma: PrismaService;
  let projectId: string;
  let environment: { id: string; token: string };
  let ownerId: string;
  let token: string;
  let apiKey: string;
  let apiKeyId: string;
  let v1Key: string;
  let bizUserId: string;
  const mailed: string[] = [];
  const createdProjectIds: string[] = [];

  const DELETE = `mutation ($projectId: String!, $code: String) {
    deleteProject(projectId: $projectId, verificationCode: $code) { success }
  }`;

  const personalKeys = async () => {
    const res = await graphql(harness.app, {
      token,
      query: 'query { apiTokens { name projectIds environmentIds } }',
    });
    return gqlData(res).apiTokens;
  };

  const companiesPath = () => `/v2/projects/${projectId}/environments/${environment.id}/companies`;

  beforeAll(async () => {
    harness = await createWebSocketTestApp();
    const { app } = harness;
    prisma = app.get(PrismaService);

    jest.spyOn(app.get(EmailService), 'send').mockImplementation(async (message) => {
      mailed.push(String(message.text ?? message.html ?? ''));
      return undefined as never;
    });

    const project = await buildProject(prisma, { name: 'gql-project-deletion' });
    projectId = project.id;
    environment = await buildEnvironment(prisma, { projectId });
    const owner = await buildAuthorizedUser(prisma, app, { projectId, role: 'OWNER' });
    ownerId = owner.user.id;
    token = owner.token;

    const event = await buildEvent(prisma, { projectId });
    const bizUser = await buildBizUser(prisma, { environmentId: environment.id });
    bizUserId = bizUser.id;
    await prisma.bizEvent.create({ data: { eventId: event.id, bizUserId } });

    const minted = await graphql(app, {
      token,
      query:
        'mutation ($input: CreateApiTokenInput!) { createApiToken(input: $input) { token apiToken { id } } }',
      variables: {
        input: {
          name: 'deletion-e2e',
          scopes: [Capability.CompanyRead],
          projectIds: [projectId],
          environmentIds: [environment.id],
        },
      },
    });
    apiKey = gqlData(minted).createApiToken.token;
    apiKeyId = gqlData(minted).createApiToken.apiToken.id;
    v1Key = (await buildAccessToken(prisma, { environmentId: environment.id })).accessToken;
  }, 60000);

  afterAll(async () => {
    if (prisma) {
      for (const id of [projectId, ...createdProjectIds]) {
        await teardownProject(prisma, id);
      }
      await prisma.user.deleteMany({ where: { id: ownerId } });
    }
    await harness?.close();
  });

  it('shows what will be deleted before the owner confirms', async () => {
    const res = await graphql(harness.app, {
      token,
      query: `query ($projectId: String!) {
        projectDeletionPreflight(projectId: $projectId) {
          projectName environments { id } blockers { type } verification gracePeriodDays
        }
      }`,
      variables: { projectId },
    });
    expect(gqlData(res).projectDeletionPreflight).toEqual({
      projectName: 'gql-project-deletion',
      environments: [{ id: environment.id }],
      blockers: [],
      verification: 'EMAIL_CODE',
      gracePeriodDays: 7,
    });
  });

  it('refuses to delete while the instance has it turned off', async () => {
    const config = harness.app.get(ConfigService);
    config.set('projects.deletionEnabled', false);
    try {
      const flags = await graphql(harness.app, {
        query: 'query { globalConfig { projectDeletionEnabled } }',
      });
      expect(gqlData(flags).globalConfig.projectDeletionEnabled).toBe(false);

      const res = await graphql(harness.app, {
        token,
        query: DELETE,
        variables: { projectId, code: '000000' },
      });
      expect(gqlErrorCode(res)).toBe('E0078');
      const project = await prisma.project.findUnique({ where: { id: projectId } });
      expect(project?.deletedAt).toBeNull();
    } finally {
      config.set('projects.deletionEnabled', true);
    }
  });

  it('deletes with the mailed code and shuts every way back in', async () => {
    const api = () =>
      request(harness.app.getHttpServer())
        .get(companiesPath())
        .set('Authorization', `Bearer ${apiKey}`);
    const v1 = () =>
      request(harness.app.getHttpServer())
        .get('/v1/companies')
        .set('Authorization', `Bearer ak_${v1Key}`);
    expect((await api()).status).toBe(200);
    expect((await v1()).status).toBe(200);
    const sdk = await connectWebSocketClient(harness.baseUrl, {
      token: environment.token,
      externalUserId: 'deletion-e2e-user',
    });
    const dropped = new Promise<void>((resolve) => sdk.socket.on('disconnect', () => resolve()));

    const requested = await graphql(harness.app, {
      token,
      query:
        'mutation ($projectId: String!) { requestProjectDeletionCode(projectId: $projectId) { success } }',
      variables: { projectId },
    });
    expect(gqlData(requested).requestProjectDeletionCode.success).toBe(true);
    const code = mailed.at(-1)?.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeDefined();

    const wrong = await graphql(harness.app, {
      token,
      query: DELETE,
      variables: { projectId, code: code === '000000' ? '111111' : '000000' },
    });
    expect(gqlErrorCode(wrong)).toBe('E0074');

    const deleted = await graphql(harness.app, {
      token,
      query: DELETE,
      variables: { projectId, code },
    });
    expect(gqlData(deleted).deleteProject.success).toBe(true);

    const row = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(row.deletedByUserId).toBe(ownerId);
    expect(row.purgeAfter!.getTime() - row.deletedAt!.getTime()).toBe(7 * 24 * 60 * 60 * 1000);

    // The code is single use.
    const replay = await graphql(harness.app, {
      token,
      query: DELETE,
      variables: { projectId, code },
    });
    expect(isPermissionDenied(replay)).toBe(true);

    await dropped;
    const config = await graphql(harness.app, {
      token,
      query: 'query ($projectId: String!) { getProjectConfig(projectId: $projectId) { planType } }',
      variables: { projectId },
    });
    expect(isPermissionDenied(config)).toBe(true);

    const me = await graphql(harness.app, {
      token,
      query: 'query { me { projects { project { id } } } }',
    });
    expect(gqlData(me).me.projects).toEqual([]);

    expect(await personalKeys()).toEqual([
      { name: 'deletion-e2e', projectIds: [], environmentIds: [] },
    ]);

    const refusedSdk = await connectExpectingError(harness.baseUrl, {
      token: environment.token,
      externalUserId: 'deletion-e2e-user',
    });
    expect(refusedSdk).toBeInstanceOf(Error);

    const refusedApi = await api();
    expect(refusedApi.status).toBe(403);

    const refusedV1 = await v1();
    expect(refusedV1.status).toBe(403);
    expect(refusedV1.body.error.code).toBe('E1000');

    // Sent after the mutation answers; long done by now.
    expect(
      mailed.filter((text) => text.includes('deleted the project gql-project-deletion')),
    ).toHaveLength(1);
  });

  it('lets an owner who deleted their only project create a new one', async () => {
    const res = await graphql(harness.app, {
      token,
      query:
        'mutation ($data: CreateOwnedProjectInput!) { createOwnedProject(data: $data) { id } }',
      variables: { data: { name: 'Fresh start' } },
    });
    const created = gqlData(res).createOwnedProject;
    createdProjectIds.push(created.id);
    expect(created.id).not.toBe(projectId);

    // A multi-project key retains only its surviving project and environment.
    const liveEnv = await prisma.environment.findFirstOrThrow({ where: { projectId: created.id } });
    const key = await prisma.apiToken.update({
      where: { id: apiKeyId },
      data: {
        allowedEnvironmentIds: [environment.id, liveEnv.id],
        projects: { create: { projectId: created.id } },
      },
    });
    expect(await personalKeys()).toEqual([
      { name: key.name, projectIds: [created.id], environmentIds: [liveEnv.id] },
    ]);
  });

  it('purges the data idempotently and keeps the user', async () => {
    await prisma.project.update({
      where: { id: projectId },
      data: { purgeAfter: new Date(Date.now() - 1000) },
    });
    const purge = harness.app.get(ProjectPurgeService);

    await purge.purgeProject(projectId);
    // A rerun after an interruption must be a harmless no-op.
    await purge.purgeProject(projectId);

    expect(await prisma.project.findUnique({ where: { id: projectId } })).toBeNull();
    expect((await personalKeys())[0].environmentIds).not.toContain(environment.id);
    expect(await prisma.environment.count({ where: { projectId } })).toBe(0);
    expect(await prisma.bizUser.count({ where: { id: bizUserId } })).toBe(0);
    expect(await prisma.bizEvent.count({ where: { bizUserId } })).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: ownerId } })).not.toBeNull();
  });
});
