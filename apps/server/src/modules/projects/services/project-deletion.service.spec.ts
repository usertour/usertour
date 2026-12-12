import { renderProjectDeletedEmail } from '@usertour/emails';

import {
  InvalidProjectDeletionCodeError,
  ParamsError,
  ProjectDeletionCodeCooldownError,
  ProjectDeletionDisabledError,
  ProjectHasActiveSubscriptionError,
  ProjectNameMismatchError,
  ProjectNotFoundError,
  TooManyProjectDeletionAttemptsError,
} from '@/modules/common/errors/errors';

import { PROJECT_DELETED } from '../constants/project-deleted.constant';
import {
  ProjectDeletionBlockerType,
  ProjectDeletionVerification,
} from '../types/project-deletion-preflight.type';
import { ProjectDeletionService } from './project-deletion.service';

jest.mock('@usertour/emails', () => ({
  renderProjectDeletionCodeEmail: (props: { code: string }) => ({
    subject: 'Project deletion code',
    html: props.code,
    text: props.code,
  }),
  renderProjectDeletedEmail: jest.fn(() => ({ subject: 'Project deleted', html: '', text: '' })),
}));

// Enough of RedisService for the code flow to run for real: the hash, the
// attempt counter, the cooldown and the single-use delete.
const createFakeRedis = () => {
  const store = new Map<string, string>();
  const remove = (keys: string | string[]) =>
    [keys].flat().reduce((removed, key) => removed + (store.delete(key) ? 1 : 0), 0);
  return {
    store,
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    setex: jest.fn(async (key: string, _seconds: number, value: string) => {
      store.set(key, value);
    }),
    del: jest.fn(async (keys: string | string[]) => {
      remove(keys);
    }),
    incrWithExpire: jest.fn(async (key: string) => {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, String(next));
      return next;
    }),
    getClient: () => ({ del: async (key: string) => remove(key) }),
  };
};

const OWNER = { id: 'user-1', email: 'owner@example.com' };
const PROJECT = { id: 'project-1', name: 'Acme', subscriptionId: null as string | null };

describe('ProjectDeletionService', () => {
  let prisma: any;
  let redis: ReturnType<typeof createFakeRedis>;
  let email: { isConfigured: boolean; send: jest.Mock; sendOrLog: jest.Mock };
  let events: { emit: jest.Mock };
  let service: ProjectDeletionService;

  const createService = (graceDays: number, deletionEnabled?: boolean) =>
    new ProjectDeletionService(
      prisma,
      redis as any,
      email as any,
      events as any,
      {
        get: (key: string) =>
          ({
            'projects.deletionGraceDays': graceDays,
            'projects.deletionEnabled': deletionEnabled,
          })[key],
      } as any,
    );

  const mailedCode = (): string => email.send.mock.calls.at(-1)[0].text;

  beforeEach(() => {
    prisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({ ...PROJECT }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      environment: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'env-1', name: 'Production' },
          { id: 'env-2', name: 'Staging' },
        ]),
      },
      subscription: { findUnique: jest.fn().mockResolvedValue(null) },
      invite: { updateMany: jest.fn() },
      oAuthGrant: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      apiToken: { updateMany: jest.fn() },
      oAuthAuthorizationCode: { deleteMany: jest.fn() },
      userOnProject: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn(),
      },
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
    };
    redis = createFakeRedis();
    email = {
      isConfigured: true,
      send: jest.fn().mockResolvedValue(undefined),
      sendOrLog: jest.fn().mockResolvedValue(undefined),
    };
    events = { emit: jest.fn() };
    service = createService(7);
  });

  describe('getPreflight', () => {
    it('refuses every step while the instance has deletion turned off', async () => {
      service = createService(7, false);

      await expect(service.getPreflight(PROJECT.id)).rejects.toBeInstanceOf(
        ProjectDeletionDisabledError,
      );
      await expect(service.requestCode(PROJECT.id, OWNER)).rejects.toBeInstanceOf(
        ProjectDeletionDisabledError,
      );
      await expect(
        service.deleteProject(PROJECT.id, OWNER, { verificationCode: '000000' }),
      ).rejects.toBeInstanceOf(ProjectDeletionDisabledError);
      expect(prisma.project.findFirst).not.toHaveBeenCalled();
      expect(email.send).not.toHaveBeenCalled();
      expect(prisma.project.updateMany).not.toHaveBeenCalled();
    });

    it('blocks while a subscription still renews', async () => {
      prisma.project.findFirst.mockResolvedValue({ ...PROJECT, subscriptionId: 'sub_1' });
      prisma.subscription.findUnique.mockResolvedValue({
        status: 'active',
        cancelAt: null,
        planType: 'growth',
        interval: 'monthly',
      });

      const preflight = await service.getPreflight(PROJECT.id);

      expect(preflight.blockers).toEqual([
        {
          type: ProjectDeletionBlockerType.ACTIVE_SUBSCRIPTION,
          planType: 'growth',
          interval: 'monthly',
        },
      ]);
      expect(preflight.environments).toHaveLength(2);
    });

    it('lets a subscription already scheduled to cancel through, reporting when', async () => {
      const cancelAt = new Date('2026-12-01T00:00:00Z');
      prisma.project.findFirst.mockResolvedValue({ ...PROJECT, subscriptionId: 'sub_1' });
      prisma.subscription.findUnique.mockResolvedValue({
        status: 'active',
        cancelAt,
        planType: 'growth',
        interval: 'monthly',
      });

      const preflight = await service.getPreflight(PROJECT.id);

      expect(preflight.blockers).toEqual([]);
      expect(preflight.subscriptionCancelAt).toEqual(cancelAt);
    });

    it('falls back to typing the name when email is not configured', async () => {
      email.isConfigured = false;

      const preflight = await service.getPreflight(PROJECT.id);

      expect(preflight.verification).toBe(ProjectDeletionVerification.TYPE_NAME);
    });
  });

  describe('email code', () => {
    it('deletes with the mailed code and accepts it only once', async () => {
      prisma.userOnProject.findMany.mockResolvedValue([{ userId: OWNER.id }]);
      prisma.userOnProject.findFirst.mockResolvedValue({ id: 'membership-2' });

      await service.requestCode(PROJECT.id, OWNER);
      const code = mailedCode();
      expect(email.send).toHaveBeenCalledWith(expect.objectContaining({ to: OWNER.email }));
      expect(code).toMatch(/^\d{6}$/);

      await expect(
        service.deleteProject(PROJECT.id, OWNER, { verificationCode: code }),
      ).resolves.toEqual({ success: true });

      expect(prisma.project.updateMany).toHaveBeenCalledWith({
        where: { id: PROJECT.id, deletedAt: null },
        data: expect.objectContaining({
          deletedAt: expect.any(Date),
          deletedByUserId: OWNER.id,
          purgeAfter: expect.any(Date),
          usesInstanceLicense: false,
        }),
      });
      expect(prisma.userOnProject.update).toHaveBeenCalledWith({
        where: { id: 'membership-2' },
        data: { actived: true },
      });
      expect(events.emit).toHaveBeenCalledWith(PROJECT_DELETED, {
        projectId: PROJECT.id,
        environmentIds: ['env-1', 'env-2'],
      });

      await expect(
        service.deleteProject(PROJECT.id, OWNER, { verificationCode: code }),
      ).rejects.toBeInstanceOf(InvalidProjectDeletionCodeError);
    });

    it('voids the code after too many wrong attempts', async () => {
      await service.requestCode(PROJECT.id, OWNER);
      const code = mailedCode();
      const wrong = code === '000000' ? '111111' : '000000';

      for (let attempt = 1; attempt < 5; attempt++) {
        await expect(
          service.deleteProject(PROJECT.id, OWNER, { verificationCode: wrong }),
        ).rejects.toBeInstanceOf(InvalidProjectDeletionCodeError);
      }
      await expect(
        service.deleteProject(PROJECT.id, OWNER, { verificationCode: wrong }),
      ).rejects.toBeInstanceOf(TooManyProjectDeletionAttemptsError);
      await expect(
        service.deleteProject(PROJECT.id, OWNER, { verificationCode: code }),
      ).rejects.toBeInstanceOf(InvalidProjectDeletionCodeError);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("does not accept another member's code", async () => {
      await service.requestCode(PROJECT.id, OWNER);

      await expect(
        service.deleteProject(
          PROJECT.id,
          { id: 'user-2', email: 'other@example.com' },
          { verificationCode: mailedCode() },
        ),
      ).rejects.toBeInstanceOf(InvalidProjectDeletionCodeError);
    });

    it('rate-limits resends', async () => {
      await service.requestCode(PROJECT.id, OWNER);

      await expect(service.requestCode(PROJECT.id, OWNER)).rejects.toBeInstanceOf(
        ProjectDeletionCodeCooldownError,
      );
      expect(email.send).toHaveBeenCalledTimes(1);
    });

    it('drops an unsent code and lets the owner retry at once', async () => {
      email.send.mockRejectedValueOnce(new Error('SMTP down'));

      await expect(service.requestCode(PROJECT.id, OWNER)).rejects.toThrow('SMTP down');
      expect([...redis.store.keys()].some((key) => key.includes(':code:'))).toBe(false);

      await expect(service.requestCode(PROJECT.id, OWNER)).resolves.toEqual({ success: true });
    });
  });

  describe('typed name', () => {
    beforeEach(() => {
      email.isConfigured = false;
    });

    it('refuses to mail a code', async () => {
      await expect(service.requestCode(PROJECT.id, OWNER)).rejects.toBeInstanceOf(ParamsError);
    });

    it('requires the exact project name', async () => {
      await expect(
        service.deleteProject(PROJECT.id, OWNER, { confirmText: 'acme' }),
      ).rejects.toBeInstanceOf(ProjectNameMismatchError);

      await expect(
        service.deleteProject(PROJECT.id, OWNER, { confirmText: ' Acme ' }),
      ).resolves.toEqual({ success: true });
    });

    it('never takes an empty confirmation, even for a blank-named project', async () => {
      prisma.project.findFirst.mockResolvedValue({ ...PROJECT, name: '  ' });

      await expect(service.deleteProject(PROJECT.id, OWNER, {})).rejects.toBeInstanceOf(
        ProjectNameMismatchError,
      );
      await expect(
        service.deleteProject(PROJECT.id, OWNER, { confirmText: ' ' }),
      ).rejects.toBeInstanceOf(ProjectNameMismatchError);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  it('refuses while a subscription still renews', async () => {
    email.isConfigured = false;
    prisma.project.findFirst.mockResolvedValue({ ...PROJECT, subscriptionId: 'sub_1' });
    prisma.subscription.findUnique.mockResolvedValue({
      status: 'trialing',
      cancelAt: null,
      planType: 'starter',
      interval: 'yearly',
    });

    await expect(
      service.deleteProject(PROJECT.id, OWNER, { confirmText: PROJECT.name }),
    ).rejects.toBeInstanceOf(ProjectHasActiveSubscriptionError);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('reports a project deleted concurrently as not found', async () => {
    email.isConfigured = false;
    prisma.project.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.deleteProject(PROJECT.id, OWNER, { confirmText: PROJECT.name }),
    ).rejects.toBeInstanceOf(ProjectNotFoundError);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('reports and stamps the configured grace period', async () => {
    email.isConfigured = false;
    service = createService(30);

    await expect(service.getPreflight(PROJECT.id)).resolves.toMatchObject({ gracePeriodDays: 30 });
    await service.deleteProject(PROJECT.id, OWNER, { confirmText: PROJECT.name });

    const { data } = prisma.project.updateMany.mock.calls[0][0];
    expect(data.purgeAfter.getTime() - data.deletedAt.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
  });

  describe('deleted notification', () => {
    // The notification is sent after deleteProject returns.
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const renderDeleted = renderProjectDeletedEmail as jest.Mock;

    beforeEach(() => {
      renderDeleted.mockClear();
    });

    it('mails the owner and every admin once, naming who deleted it and when the data goes', async () => {
      prisma.project.findFirst.mockResolvedValue({ ...PROJECT, subscriptionId: 'sub_1' });
      prisma.subscription.findUnique.mockResolvedValue({
        status: 'active',
        cancelAt: new Date('2026-12-31T00:00:00Z'),
        planType: 'growth',
        interval: 'monthly',
      });
      prisma.userOnProject.findMany.mockImplementation(async ({ where }) =>
        where.role
          ? [
              { user: { email: OWNER.email } },
              { user: { email: 'admin@example.com' } },
              { user: { email: null } },
            ]
          : [],
      );

      const jane = { ...OWNER, name: 'Jane' };
      await service.requestCode(PROJECT.id, jane);
      await service.deleteProject(PROJECT.id, jane, { verificationCode: mailedCode() });
      await settle();

      expect(prisma.userOnProject.findMany).toHaveBeenCalledWith({
        where: { projectId: PROJECT.id, role: { in: ['OWNER', 'ADMIN'] } },
        select: { user: { select: { email: true } } },
      });
      expect(email.sendOrLog.mock.calls.map(([input]) => input.to)).toEqual([
        OWNER.email,
        'admin@example.com',
      ]);
      const { data } = prisma.project.updateMany.mock.calls[0][0];
      expect(renderDeleted).toHaveBeenCalledWith({
        projectName: PROJECT.name,
        deletedBy: `Jane (${OWNER.email})`,
        deletedAt: data.deletedAt,
        purgeAfter: data.purgeAfter,
        subscriptionCancellationScheduled: true,
      });
    });

    it('still reports the delete when the notification fails', async () => {
      prisma.userOnProject.findMany.mockImplementation(async ({ where }) => {
        if (where.role) {
          throw new Error('database down');
        }
        return [];
      });

      await service.requestCode(PROJECT.id, OWNER);
      await expect(
        service.deleteProject(PROJECT.id, OWNER, { verificationCode: mailedCode() }),
      ).resolves.toEqual({ success: true });
      await settle();

      expect(email.sendOrLog).not.toHaveBeenCalled();
    });

    it('sends nothing when email is not configured', async () => {
      email.isConfigured = false;

      await service.deleteProject(PROJECT.id, OWNER, { confirmText: PROJECT.name });
      await settle();

      expect(renderDeleted).not.toHaveBeenCalled();
      expect(email.sendOrLog).not.toHaveBeenCalled();
    });
  });
});
