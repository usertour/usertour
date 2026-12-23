import { NoPermissionError } from '@/modules/common/errors/errors';

import { ScopeKind, type ScopeServices, createScopeResolvers } from './scope-resolver.registry';

const FILE_ID = '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70';

describe('scope resolvers', () => {
  // proj-1 owns env-1 and entities *-1; proj-2 owns env-2 (for cross-project checks).
  const services: ScopeServices = {
    getEntityProjectId: async (model, id) => {
      if (model === 'attribute' && id === 'attr-1') return 'proj-1';
      if (model === 'segment' && id === 'seg-1') return 'proj-1';
      if (model === 'localization' && id === 'loc-1') return 'proj-1';
      if (model === 'localization' && id === 'loc-2') return 'proj-2';
      return null;
    },
    getEnvironmentProjectId: async (environmentId) =>
      environmentId === 'env-1' ? 'proj-1' : environmentId === 'env-2' ? 'proj-2' : null,
    getContentProjectId: async (contentId) => (contentId === 'content-1' ? 'proj-1' : null),
    getVersionProjectId: async (versionId) => (versionId === 'version-1' ? 'proj-1' : null),
    getStepProjectId: async (stepId) => (stepId === 'step-1' ? 'proj-1' : null),
    getSessionProjectId: async (sessionId) => (sessionId === 'session-1' ? 'proj-1' : null),
    getIntegrationEnvironmentId: async (integrationId) =>
      integrationId === 'int-1' ? 'env-1' : null,
    getWebhookEnvironmentId: async (webhookId) => (webhookId === 'wh-1' ? 'env-1' : null),
    getFileProjectId: async (fileId) => {
      if (!/^[0-9a-f-]{36}$/i.test(fileId)) {
        throw new Error('Prisma rejects a malformed UUID');
      }
      return fileId === FILE_ID ? 'proj-1' : null;
    },
  };
  const resolvers = createScopeResolvers(services);

  describe('Project', () => {
    it('reads projectId from args / data / query', async () => {
      expect(await resolvers[ScopeKind.Project]({ projectId: 'proj-1' })).toMatchObject({
        projectId: 'proj-1',
      });
      expect(await resolvers[ScopeKind.Project]({ data: { projectId: 'proj-2' } })).toMatchObject({
        projectId: 'proj-2',
      });
      expect(await resolvers[ScopeKind.Project]({})).toBeNull();
    });
  });

  describe('Attribute (project-level entity)', () => {
    it('derives project from the entity id (update/delete)', async () => {
      expect(await resolvers[ScopeKind.Attribute]({ data: { id: 'attr-1' } })).toMatchObject({
        projectId: 'proj-1',
      });
    });
    it('falls back to explicit projectId when there is no id (create/list)', async () => {
      expect(await resolvers[ScopeKind.Attribute]({ projectId: 'proj-9' })).toMatchObject({
        projectId: 'proj-9',
      });
    });
    it('returns null for an unknown entity id', async () => {
      expect(await resolvers[ScopeKind.Attribute]({ data: { id: 'nope' } })).toBeNull();
    });
    it('throws when a client-supplied projectId disagrees', async () => {
      await expect(
        resolvers[ScopeKind.Attribute]({ data: { id: 'attr-1' }, projectId: 'other' }),
      ).rejects.toBeInstanceOf(NoPermissionError);
    });
  });

  describe('Environment', () => {
    it('derives project from environmentId', async () => {
      expect(await resolvers[ScopeKind.Environment]({ environmentId: 'env-1' })).toMatchObject({
        projectId: 'proj-1',
      });
    });
    it('returns null when environment is unknown / absent', async () => {
      expect(await resolvers[ScopeKind.Environment]({ environmentId: 'nope' })).toBeNull();
      expect(await resolvers[ScopeKind.Environment]({})).toBeNull();
    });
    it('throws on cross-project projectId mismatch', async () => {
      await expect(
        resolvers[ScopeKind.Environment]({ environmentId: 'env-1', projectId: 'other' }),
      ).rejects.toBeInstanceOf(NoPermissionError);
    });
  });

  describe('Content', () => {
    it('derives project from contentId / versionId / stepId', async () => {
      expect(await resolvers[ScopeKind.Content]({ contentId: 'content-1' })).toMatchObject({
        projectId: 'proj-1',
      });
      expect(
        await resolvers[ScopeKind.Content]({ data: { versionId: 'version-1' } }),
      ).toMatchObject({ projectId: 'proj-1' });
      expect(await resolvers[ScopeKind.Content]({ stepId: 'step-1' })).toMatchObject({
        projectId: 'proj-1',
      });
    });
    it('uses explicit environmentId when no entity id is present (create/query)', async () => {
      expect(
        await resolvers[ScopeKind.Content]({ data: { environmentId: 'env-1' } }),
      ).toMatchObject({ projectId: 'proj-1' });
    });
    it('throws when referenced localization is in another project', async () => {
      await expect(
        resolvers[ScopeKind.Content]({ data: { versionId: 'version-1', localizationId: 'loc-2' } }),
      ).rejects.toBeInstanceOf(NoPermissionError);
    });
    it('allows when referenced localization is in the same project', async () => {
      expect(
        await resolvers[ScopeKind.Content]({
          data: { versionId: 'version-1', localizationId: 'loc-1' },
        }),
      ).toMatchObject({ projectId: 'proj-1' });
    });
  });

  describe('Session', () => {
    it('derives project from sessionId → content.projectId', async () => {
      expect(await resolvers[ScopeKind.Session]({ sessionId: 'session-1' })).toEqual({
        projectId: 'proj-1',
      });
    });
    it('returns null for unknown / absent session', async () => {
      expect(await resolvers[ScopeKind.Session]({ sessionId: 'nope' })).toBeNull();
      expect(await resolvers[ScopeKind.Session]({})).toBeNull();
    });
  });

  describe('Segment', () => {
    it('derives project from segment id in any of the accepted arg shapes', async () => {
      expect(await resolvers[ScopeKind.Segment]({ data: { id: 'seg-1' } })).toMatchObject({
        projectId: 'proj-1',
      });
      expect(await resolvers[ScopeKind.Segment]({ data: { segmentId: 'seg-1' } })).toMatchObject({
        projectId: 'proj-1',
      });
      expect(
        await resolvers[ScopeKind.Segment]({ data: { userOnSegment: [{ segmentId: 'seg-1' }] } }),
      ).toMatchObject({ projectId: 'proj-1' });
      expect(
        await resolvers[ScopeKind.Segment]({
          data: { companyOnSegment: [{ segmentId: 'seg-1' }] },
        }),
      ).toMatchObject({ projectId: 'proj-1' });
    });
    it('returns null when no segment id is present', async () => {
      expect(await resolvers[ScopeKind.Segment]({ data: {} })).toBeNull();
    });
    it('throws on cross-project projectId mismatch', async () => {
      await expect(
        resolvers[ScopeKind.Segment]({ data: { id: 'seg-1' }, projectId: 'other' }),
      ).rejects.toBeInstanceOf(NoPermissionError);
    });
  });

  describe('Integration', () => {
    it('derives project from integrationId → environment', async () => {
      expect(await resolvers[ScopeKind.Integration]({ integrationId: 'int-1' })).toEqual({
        projectId: 'proj-1',
      });
    });
    it('derives project from a bare id (delete/test/messages)', async () => {
      expect(await resolvers[ScopeKind.Integration]({ data: { id: 'int-1' } })).toEqual({
        projectId: 'proj-1',
      });
    });
    it('falls back to explicit environmentId when there is no id (list/upsert)', async () => {
      expect(await resolvers[ScopeKind.Integration]({ environmentId: 'env-2' })).toEqual({
        projectId: 'proj-2',
      });
    });
    it('returns null when nothing resolves', async () => {
      expect(await resolvers[ScopeKind.Integration]({})).toBeNull();
      expect(await resolvers[ScopeKind.Integration]({ integrationId: 'nope' })).toBeNull();
    });
  });

  describe('Webhook', () => {
    it('derives project from the webhook id → environment', async () => {
      expect(await resolvers[ScopeKind.Webhook]({ data: { id: 'wh-1' } })).toEqual({
        projectId: 'proj-1',
      });
      expect(await resolvers[ScopeKind.Webhook]({ webhookId: 'wh-1' })).toEqual({
        projectId: 'proj-1',
      });
    });
    it('falls back to explicit environmentId (create/list)', async () => {
      expect(await resolvers[ScopeKind.Webhook]({ data: { environmentId: 'env-1' } })).toEqual({
        projectId: 'proj-1',
      });
      expect(await resolvers[ScopeKind.Webhook]({ environmentId: 'env-2' })).toEqual({
        projectId: 'proj-2',
      });
    });
    it('returns null for an unknown webhook id or missing environment', async () => {
      expect(await resolvers[ScopeKind.Webhook]({ data: { id: 'nope' } })).toBeNull();
      expect(await resolvers[ScopeKind.Webhook]({})).toBeNull();
    });
    it('throws when a client-supplied projectId disagrees (cross-project IDOR)', async () => {
      await expect(
        resolvers[ScopeKind.Webhook]({ data: { id: 'wh-1' }, projectId: 'proj-2' }),
      ).rejects.toBeInstanceOf(NoPermissionError);
    });
  });

  describe('File', () => {
    it('derives project from the file id', async () => {
      expect(await resolvers[ScopeKind.File]({ fileId: FILE_ID })).toEqual({ projectId: 'proj-1' });
    });
    it('resolves nothing for a malformed or unknown file id, without looking it up', async () => {
      expect(await resolvers[ScopeKind.File]({ fileId: 'not-a-uuid' })).toBeNull();
      expect(await resolvers[ScopeKind.File]({ fileId: 42 })).toBeNull();
      expect(await resolvers[ScopeKind.File]({})).toBeNull();
      expect(
        await resolvers[ScopeKind.File]({ fileId: '00000000-0000-4000-8000-000000000000' }),
      ).toBeNull();
    });
    it('throws when a client-supplied projectId disagrees', async () => {
      await expect(
        resolvers[ScopeKind.File]({ fileId: FILE_ID, projectId: 'proj-2' }),
      ).rejects.toBeInstanceOf(NoPermissionError);
    });
  });
});
