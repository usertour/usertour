import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'nestjs-prisma';

import { EmailService } from '@/modules/email/services/email.service';
import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import { graphql, gqlData, gqlErrorCode } from '../auth';
import { createTestApp } from '../create-test-app';
import {
  buildProject,
  buildUser,
  buildMembership,
  buildInvite,
  buildSubscription,
} from '../factories';
import { buildAuthorizedUser, teardownProject } from './_support';

/**
 * Functional e2e for the `team` GraphQL resolver — mirrors the themes template:
 * run as the project OWNER (TeamManage / TeamRead / ProjectActivate scopes),
 * assert each mutation's effect in the DB (not just the Boolean response), and
 * assert the shape of each query. Auth (who-can-call) is covered elsewhere by
 * permission.e2e-spec; here we exercise behaviour as OWNER.
 *
 * Ops covered: getInvites, getTeamMembers, getInvite (@Public), inviteTeamMember,
 * removeTeamMember, changeTeamMemberRole, cancelInvite, activeUserProject.
 *
 * Members acted upon are seeded as a SECOND user with a membership on the same
 * project. Every created user id is tracked and deleted in afterAll.
 */
describe('GraphQL team (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let projectId: string;
  let token: string;
  let ownerUserId: string;
  const userIds: string[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);

    const project = await buildProject(prisma, { name: 'gql-team' });
    projectId = project.id;
    const owner = await buildAuthorizedUser(prisma, app, { projectId, role: 'OWNER' });
    token = owner.token;
    ownerUserId = owner.user.id;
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
  });

  /** Build a member user on the shared project and track it for cleanup. */
  const seedMember = async (role: 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER', actived = true) => {
    const user = await buildUser(prisma);
    userIds.push(user.id);
    const membership = await buildMembership(prisma, {
      userId: user.id,
      projectId,
      role: role as never,
      actived,
    });
    return { user, membership };
  };

  describe('getInvites', () => {
    it('lists active invites for the project and hides canceled ones', async () => {
      const active = await buildInvite(prisma, { projectId, userId: ownerUserId });
      const canceled = await buildInvite(prisma, {
        projectId,
        userId: ownerUserId,
        canceled: true,
      });

      const res = await graphql(app, {
        token,
        query:
          'query ($projectId: String!) { getInvites(projectId: $projectId) { id email role projectId } }',
        variables: { projectId },
      });
      const invites = gqlData(res).getInvites;
      const ids = invites.map((i: { id: string }) => i.id);
      expect(ids).toContain(active.id);
      expect(ids).not.toContain(canceled.id);

      const match = invites.find((i: { id: string }) => i.id === active.id);
      expect(match).toMatchObject({ email: active.email, role: 'VIEWER', projectId });
    });
  });

  describe('getTeamMembers', () => {
    it('lists project memberships with the joined user', async () => {
      const { user, membership } = await seedMember('ADMIN');

      const res = await graphql(app, {
        token,
        query: `query ($projectId: String!) {
          getTeamMembers(projectId: $projectId) {
            id role actived user { id email }
          }
        }`,
        variables: { projectId },
      });
      const members = gqlData(res).getTeamMembers;
      const match = members.find((m: { id: string }) => m.id === membership.id);
      expect(match).toMatchObject({
        role: 'ADMIN',
        actived: true,
        user: { id: user.id, email: user.email },
      });
    });
  });

  describe('getInvite (@Public)', () => {
    it('returns an invite by its code with NO token', async () => {
      const invite = await buildInvite(prisma, { projectId, userId: ownerUserId });

      const res = await graphql(app, {
        // No `token` — this query is @Public().
        query: `query ($inviteId: String!) {
          getInvite(inviteId: $inviteId) {
            id role email recipientExists requireSso project { id name }
          }
        }`,
        variables: { inviteId: invite.code },
      });
      // The resolved `id` is the invite's real db id (service looks up by code).
      // project.id must be selected server-side (the invite SSO button needs it).
      expect(gqlData(res).getInvite).toMatchObject({
        id: invite.id,
        role: 'VIEWER',
        email: invite.email,
        recipientExists: false,
        requireSso: false, // no SSO settings on this project
        project: { id: projectId, name: 'gql-team' },
      });
    });

    it('returns null for an unknown / dead code', async () => {
      const res = await graphql(app, {
        query: 'query ($inviteId: String!) { getInvite(inviteId: $inviteId) { id } }',
        variables: { inviteId: 'no-such-code' },
      });
      expect(gqlData(res).getInvite).toBeNull();
    });
  });

  describe('inviteTeamMember', () => {
    it('keeps the email authentication requirement for the password-based invitation flow', async () => {
      const config = app.get(ConfigService);
      const previous = config.get('auth.email.enabled');
      config.set('auth.email.enabled', false);
      try {
        const response = await graphql(app, {
          token,
          query: 'mutation ($data: InviteTeamMemberInput!) { inviteTeamMember(data: $data) }',
          variables: {
            data: { projectId, email: 'invite@test.local', name: 'Guest', role: 'VIEWER' },
          },
        });
        expect(gqlErrorCode(response)).toBe('E0085');
      } finally {
        config.set('auth.email.enabled', previous);
      }
    });

    it('rolls back the pending invitation when delivery fails', async () => {
      // Isolated project so the OWNER seat + the new invite both fit, and so the
      // invite row never pollutes the shared project's getInvites assertions.
      const inviteProject = await buildProject(prisma, { name: 'gql-team-invite' });
      await buildSubscription(prisma, { projectId: inviteProject.id }); // BUSINESS: unlimited seats
      const inviter = await buildAuthorizedUser(prisma, app, {
        projectId: inviteProject.id,
        role: 'OWNER',
      });
      userIds.push(inviter.user.id);

      const email = `invitee-${Date.now()}@test.local`;
      const send = jest
        .spyOn(app.get(EmailService), 'send')
        .mockRejectedValueOnce(new EmailDeliveryError('permanent', 'EENVELOPE', 'RCPT TO', 550));
      try {
        const res = await graphql(app, {
          token: inviter.token,
          query: 'mutation ($data: InviteTeamMemberInput!) { inviteTeamMember(data: $data) }',
          variables: {
            data: { email, name: 'New Teammate', role: 'VIEWER', projectId: inviteProject.id },
          },
        });

        expect(gqlErrorCode(res)).toBe('E0033');
        const row = await prisma.invite.findFirst({
          where: { projectId: inviteProject.id, email: email.toLowerCase() },
        });
        expect(row).toMatchObject({ deleted: true });
      } finally {
        send.mockRestore();
        await teardownProject(prisma, inviteProject.id);
      }
    });
  });

  describe('removeTeamMember', () => {
    it('removes a non-owner member and deletes the UserOnProject row', async () => {
      const { user, membership } = await seedMember('VIEWER');

      const res = await graphql(app, {
        token,
        query: 'mutation ($data: RemoveTeamMemberInput!) { removeTeamMember(data: $data) }',
        variables: { data: { userId: user.id, projectId } },
      });
      expect(gqlData(res).removeTeamMember).toBe(true);

      const row = await prisma.userOnProject.findUnique({ where: { id: membership.id } });
      expect(row).toBeNull();
    });

    it('errors when trying to remove an OWNER and leaves the row intact', async () => {
      const { user, membership } = await seedMember('OWNER');

      const res = await graphql(app, {
        token,
        query: 'mutation ($data: RemoveTeamMemberInput!) { removeTeamMember(data: $data) }',
        variables: { data: { userId: user.id, projectId } },
      });
      expect(res.body.errors?.length).toBeGreaterThan(0);

      const row = await prisma.userOnProject.findUnique({ where: { id: membership.id } });
      expect(row).not.toBeNull();
    });
  });

  describe('changeTeamMemberRole', () => {
    it('changes a member role and persists it', async () => {
      const { user, membership } = await seedMember('VIEWER');

      const res = await graphql(app, {
        token,
        query: 'mutation ($data: ChangeTeamMemberRoleInput!) { changeTeamMemberRole(data: $data) }',
        variables: { data: { userId: user.id, projectId, role: 'ADMIN' } },
      });
      expect(gqlData(res).changeTeamMemberRole).toBe(true);

      const row = await prisma.userOnProject.findUnique({ where: { id: membership.id } });
      expect(row?.role).toBe('ADMIN');
    });

    it('errors for a user who is not a member', async () => {
      const stranger = await buildUser(prisma);
      userIds.push(stranger.id);

      const res = await graphql(app, {
        token,
        query: 'mutation ($data: ChangeTeamMemberRoleInput!) { changeTeamMemberRole(data: $data) }',
        variables: { data: { userId: stranger.id, projectId, role: 'ADMIN' } },
      });
      expect(res.body.errors?.length).toBeGreaterThan(0);
    });

    it('never touches the OWNER row: cannot assign OWNER, cannot change the OWNER', async () => {
      const CHANGE =
        'mutation ($data: ChangeTeamMemberRoleInput!) { changeTeamMemberRole(data: $data) }';
      const { user } = await seedMember('VIEWER');

      const promote = await graphql(app, {
        token,
        query: CHANGE,
        variables: { data: { userId: user.id, projectId, role: 'OWNER' } },
      });
      expect(promote.body.errors?.length).toBeGreaterThan(0);

      const demote = await graphql(app, {
        token,
        query: CHANGE,
        variables: { data: { userId: ownerUserId, projectId, role: 'ADMIN' } },
      });
      expect(demote.body.errors?.length).toBeGreaterThan(0);

      // Neither row moved (the shared project carries other seeded owners
      // from earlier cases, so pin the two rows rather than the owner set).
      const ownerRow = await prisma.userOnProject.findFirst({
        where: { userId: ownerUserId, projectId },
      });
      expect(ownerRow?.role).toBe('OWNER');
      const targetRow = await prisma.userOnProject.findFirst({
        where: { userId: user.id, projectId },
      });
      expect(targetRow?.role).toBe('VIEWER');
    });

    it('is open to ADMIN for non-owner rows only', async () => {
      const CHANGE =
        'mutation ($data: ChangeTeamMemberRoleInput!) { changeTeamMemberRole(data: $data) }';
      const admin = await buildAuthorizedUser(prisma, app, { projectId, role: 'ADMIN' });
      userIds.push(admin.user.id);
      const { user, membership } = await seedMember('VIEWER');

      const ok = await graphql(app, {
        token: admin.token,
        query: CHANGE,
        variables: { data: { userId: user.id, projectId, role: 'EDITOR' } },
      });
      expect(gqlData(ok).changeTeamMemberRole).toBe(true);
      expect((await prisma.userOnProject.findUnique({ where: { id: membership.id } }))?.role).toBe(
        'EDITOR',
      );

      const ownerRow = await graphql(app, {
        token: admin.token,
        query: CHANGE,
        variables: { data: { userId: ownerUserId, projectId, role: 'VIEWER' } },
      });
      expect(ownerRow.body.errors?.length).toBeGreaterThan(0);
    });
  });

  describe('transferProjectOwnership', () => {
    const TRANSFER =
      'mutation ($data: TransferProjectOwnershipInput!) { transferProjectOwnership(data: $data) }';

    it('is owner-only: ADMIN is refused (E0013)', async () => {
      const admin = await buildAuthorizedUser(prisma, app, { projectId, role: 'ADMIN' });
      userIds.push(admin.user.id);
      const res = await graphql(app, {
        token: admin.token,
        query: TRANSFER,
        variables: { data: { userId: admin.user.id, projectId } },
      });
      expect(res.body.errors?.[0]?.extensions?.code).toBe('E0013');
    });

    it('refuses a disabled account as the new owner (the project would be stranded)', async () => {
      const project = await buildProject(prisma, { name: 'gql-team-transfer-disabled' });
      const owner = await buildAuthorizedUser(prisma, app, {
        projectId: project.id,
        role: 'OWNER',
      });
      const disabled = await buildUser(prisma, { disabled: true });
      await buildMembership(prisma, { userId: disabled.id, projectId: project.id, role: 'ADMIN' });
      userIds.push(owner.user.id, disabled.id);

      const res = await graphql(app, {
        token: owner.token,
        query: TRANSFER,
        variables: { data: { userId: disabled.id, projectId: project.id } },
      });
      expect(res.body.errors?.length).toBeGreaterThan(0);
      const rows = await prisma.userOnProject.findMany({ where: { projectId: project.id } });
      expect(rows.find((row) => row.userId === owner.user.id)?.role).toBe('OWNER');
      expect(rows.find((row) => row.userId === disabled.id)?.role).toBe('ADMIN');
      await teardownProject(prisma, project.id);
    });

    it('makes the target OWNER and demotes the previous OWNER to ADMIN, whitelists cleared', async () => {
      // A fresh project so the shared OWNER token keeps working for later tests.
      const project = await buildProject(prisma, { name: 'gql-team-transfer' });
      const owner = await buildAuthorizedUser(prisma, app, {
        projectId: project.id,
        role: 'OWNER',
      });
      const editor = await buildAuthorizedUser(prisma, app, {
        projectId: project.id,
        role: 'EDITOR',
      });
      userIds.push(owner.user.id, editor.user.id);
      await prisma.userOnProject.updateMany({
        where: { userId: editor.user.id, projectId: project.id },
        data: { allowedEnvironmentIds: [] },
      });

      const res = await graphql(app, {
        token: owner.token,
        query: TRANSFER,
        variables: { data: { userId: editor.user.id, projectId: project.id } },
      });
      expect(gqlData(res).transferProjectOwnership).toBe(true);

      const rows = await prisma.userOnProject.findMany({ where: { projectId: project.id } });
      const byUser = Object.fromEntries(rows.map((row) => [row.userId, row]));
      expect(byUser[editor.user.id]).toMatchObject({ role: 'OWNER', allowedEnvironmentIds: null });
      expect(byUser[owner.user.id]).toMatchObject({ role: 'ADMIN', allowedEnvironmentIds: null });

      // The demoted owner is now an ADMIN: no longer allowed to transfer.
      const again = await graphql(app, {
        token: owner.token,
        query: TRANSFER,
        variables: { data: { userId: owner.user.id, projectId: project.id } },
      });
      expect(again.body.errors?.[0]?.extensions?.code).toBe('E0013');
      await teardownProject(prisma, project.id);
    });
  });

  describe('cancelInvite', () => {
    it('cancels an invite and sets canceled=true', async () => {
      const invite = await buildInvite(prisma, { projectId, userId: ownerUserId });

      const res = await graphql(app, {
        token,
        query: 'mutation ($data: CancelInviteInput!) { cancelInvite(data: $data) }',
        variables: { data: { inviteId: invite.id, projectId } },
      });
      expect(gqlData(res).cancelInvite).toBe(true);

      const row = await prisma.invite.findUnique({ where: { id: invite.id } });
      expect(row?.canceled).toBe(true);
    });

    it('errors when the invite does not belong to the project', async () => {
      const otherProject = await buildProject(prisma, { name: 'gql-team-other' });
      const invite = await buildInvite(prisma, { projectId: otherProject.id });

      const res = await graphql(app, {
        token,
        query: 'mutation ($data: CancelInviteInput!) { cancelInvite(data: $data) }',
        // Cancelling project B's invite via project A's scope must fail.
        variables: { data: { inviteId: invite.id, projectId } },
      });
      expect(res.body.errors?.length).toBeGreaterThan(0);

      const row = await prisma.invite.findUnique({ where: { id: invite.id } });
      expect(row?.canceled).toBe(false);

      await teardownProject(prisma, otherProject.id);
    });
  });

  describe('activeUserProject', () => {
    it('activates the membership and deactivates the user other memberships', async () => {
      // Seed the member's membership on our project as inactive, plus a second
      // membership on another project that is currently active. activeUserProject
      // must flip ours to active and the other to inactive.
      const user = await buildUser(prisma);
      userIds.push(user.id);
      const target = await buildMembership(prisma, {
        userId: user.id,
        projectId,
        role: 'VIEWER' as never,
        actived: false,
      });
      const otherProject = await buildProject(prisma, { name: 'gql-team-active-other' });
      const otherMembership = await buildMembership(prisma, {
        userId: user.id,
        projectId: otherProject.id,
        role: 'VIEWER' as never,
        actived: true,
      });

      const res = await graphql(app, {
        token,
        query: 'mutation ($data: ActiveUserProjectInput!) { activeUserProject(data: $data) }',
        variables: { data: { userId: user.id, projectId } },
      });
      expect(gqlData(res).activeUserProject).toBe(true);

      const [ours, other] = await Promise.all([
        prisma.userOnProject.findUnique({ where: { id: target.id } }),
        prisma.userOnProject.findUnique({ where: { id: otherMembership.id } }),
      ]);
      expect(ours?.actived).toBe(true);
      expect(other?.actived).toBe(false);

      await teardownProject(prisma, otherProject.id);
    });
  });
});
