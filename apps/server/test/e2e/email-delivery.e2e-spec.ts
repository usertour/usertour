import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { getQueueOptionsToken, getQueueToken, getSharedConfigToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { renderWebhookAutoDisabledEmail } from '@usertour/emails';
import type { Job, Queue, QueueOptions, Worker } from 'bullmq';
import { PrismaService } from 'nestjs-prisma';

import {
  QUEUE_SEND_MAGIC_LINK_EMAIL,
  QUEUE_SEND_RESET_PASSWORD_EMAIL,
} from '@/modules/auth/constants/auth-queues.constant';
import {
  SendMagicLinkEmailProcessor,
  SendResetPasswordEmailProcessor,
} from '@/modules/auth/processors/auth.processor';
import { AuthService } from '@/modules/auth/services/auth.service';
import { RedisService } from '@/modules/common/services/redis.service';
import { EmailService } from '@/modules/email/services/email.service';
import { parseEmailConfig } from '@/modules/email/utils/email-config.util';
import { ProjectDeletionService } from '@/modules/projects/services/project-deletion.service';
import { TeamService } from '@/modules/team/services/team.service';
import { createTestApp } from './create-test-app';
import { buildProject, buildSubscription, buildUser } from './factories';
import { teardownProject } from './gql/_support';
import { startSmtpInbox } from './smtp-inbox';

const homepageUrl = 'https://app.example.org';

async function nextJob(worker: Worker, event: 'completed' | 'failed'): Promise<Job> {
  const [job] = await once(worker, event, { signal: AbortSignal.timeout(25_000) });
  return job;
}

describe('transactional email delivery (e2e)', () => {
  const prefix = `mail-test-${randomUUID()}`;
  const queues = [QUEUE_SEND_MAGIC_LINK_EMAIL, QUEUE_SEND_RESET_PASSWORD_EMAIL];
  let app: INestApplication;
  let prisma: PrismaService;
  let auth: AuthService;
  let inbox: Awaited<ReturnType<typeof startSmtpInbox>>;

  // Never read the developer's SMTP credentials or send outside this process.
  function mailer(settings: NodeJS.ProcessEnv) {
    const email = parseEmailConfig({
      EMAIL_HOST: '127.0.0.1',
      EMAIL_PORT: String(inbox.port),
      EMAIL_SENDER: 'Example <sender@example.org>',
      EMAIL_REPLY_TO: 'support@example.org',
      ...settings,
    });
    return new EmailService(new ConfigService({ email, app: { homepageUrl } }));
  }

  beforeAll(async () => {
    inbox = await startSmtpInbox();
    app = await createTestApp((builder) => {
      // Scope producers and workers to this suite, including delayed retries.
      for (const name of queues) {
        builder.overrideProvider(getQueueOptionsToken(name)).useFactory({
          inject: [getSharedConfigToken()],
          factory: (options: QueueOptions) => ({ ...options, name, prefix }),
        });
      }
      return builder.overrideProvider(EmailService).useValue(mailer({ EMAIL_ENCRYPTION: 'none' }));
    });
    app.get(ConfigService).set('app.homepageUrl', homepageUrl);
    auth = app.get(AuthService);
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    inbox.messages.length = 0;
    inbox.commands.length = 0;
    inbox.replies.length = 0;
  });

  afterAll(async () => {
    try {
      if (app) {
        for (const name of queues) {
          const queue = app.get<Queue>(getQueueToken(name));
          if (queue.opts.prefix === prefix) await queue.obliterate();
        }
      }
    } finally {
      await app?.close();
      await inbox?.close();
    }
  });

  it('resumes after a previous worker left a lease without consuming an SMTP attempt', async () => {
    const email = `${randomUUID()}@test.local`;
    const { worker } = app.get(SendMagicLinkEmailProcessor);
    const hash = createHash('md5').update(email).digest('hex');
    const lease = await app.get(RedisService).acquireLease(`magic-link-email:${hash}`, 2);
    expect(lease).toBeTruthy();
    try {
      const [job] = await Promise.all([nextJob(worker, 'completed'), auth.createMagicLink(email)]);
      expect(job.attemptsStarted).toBeGreaterThan(1);
      expect(job.attemptsMade).toBe(1);
      expect(inbox.messages).toHaveLength(1);
    } finally {
      await lease.release();
      await prisma.register.deleteMany({ where: { email } });
    }
  });

  it('retries a 451 with the same verification link and records acceptance', async () => {
    const email = `${randomUUID()}@test.local`;
    const { worker } = app.get(SendMagicLinkEmailProcessor);
    inbox.replies.push(451);
    try {
      const [job, register] = await Promise.all([
        nextJob(worker, 'completed'),
        auth.createMagicLink(email),
      ]);
      expect(job.attemptsMade).toBe(2);
      expect(inbox.messages).toHaveLength(2);
      for (const raw of inbox.messages) {
        expect(raw).toContain('From: Example <sender@example.org>');
        expect(raw).toContain('Reply-To: support@example.org');
        expect(raw).toContain(`To: ${email}`);
        expect(raw).toContain('Content-Type: text/plain');
        expect(raw).toContain('Content-Type: text/html');
        // A quoted-printable soft break can split the link across MIME lines.
        expect(raw.replace(/=\r\n/g, '')).toContain(
          `${homepageUrl}/auth/registration/${register.code}`,
        );
      }
      const row = await prisma.register.findUniqueOrThrow({ where: { id: register.id } });
      expect(row.processed).toBe(true);
    } finally {
      await prisma.register.deleteMany({ where: { email } });
    }
  });

  it.each([550, 'disconnect'] as const)(
    'stops on %s after DATA and only allows immediate resend on definite rejection',
    async (reply) => {
      const email = `${randomUUID()}@test.local`;
      const { worker } = app.get(SendMagicLinkEmailProcessor);
      inbox.replies.push(reply);
      try {
        const [job, register] = await Promise.all([
          nextJob(worker, 'failed'),
          auth.createMagicLink(email),
        ]);
        expect(await job.getState()).toBe('failed');
        expect(job.attemptsMade).toBe(1);
        expect(inbox.messages).toHaveLength(1);
        const saved = await app
          .get<Queue>(getQueueToken(QUEUE_SEND_MAGIC_LINK_EMAIL))
          .getJob(job.id);
        expect(saved.failedReason).toContain('verify-email');
        const details = JSON.stringify([saved.failedReason, saved.stacktrace]);
        for (const value of [email, register.id, register.code, 'test response']) {
          expect(details).not.toContain(value);
        }
        const [resend] = await Promise.all([
          nextJob(worker, 'completed'),
          auth.resendMargicLink(register.id),
        ]);
        expect(resend.id).not.toBe(job.id);
        expect(inbox.messages).toHaveLength(reply === 'disconnect' ? 1 : 2);
      } finally {
        await prisma.register.deleteMany({ where: { email } });
      }
    },
  );

  it('keeps the address cooldown across jobs when recording SMTP acceptance fails', async () => {
    const email = `${randomUUID()}@test.local`;
    const { worker } = app.get(SendMagicLinkEmailProcessor);
    const write = jest
      .spyOn(prisma.register, 'updateMany')
      .mockRejectedValueOnce(new Error('write unavailable'));
    try {
      const [failed, register] = await Promise.all([
        nextJob(worker, 'failed'),
        auth.createMagicLink(email),
      ]);
      expect(inbox.messages).toHaveLength(1);
      const row = await prisma.register.findUniqueOrThrow({ where: { id: register.id } });
      expect(row.processed).toBe(false);
      const client = app.get(RedisService).getClient();
      const hash = createHash('md5').update(email).digest('hex');
      const key = `auth-email:verify-email:cooldown:${hash}`;
      const remaining = await client.pttl(key);
      expect(remaining).toBeGreaterThan(50_000);
      expect(remaining).toBeLessThanOrEqual(60_000);
      const [resend] = await Promise.all([
        nextJob(worker, 'completed'),
        auth.createMagicLink(email),
      ]);
      expect(resend.id).not.toBe(failed.id);
      expect(inbox.messages).toHaveLength(1);

      // Expire this test address's cooldown without waiting a minute.
      await client.pexpire(key, 0);
      await Promise.all([nextJob(worker, 'completed'), auth.resendMargicLink(register.id)]);
      expect(inbox.messages).toHaveLength(2);
    } finally {
      write.mockRestore();
      await prisma.register.deleteMany({ where: { email } });
    }
  });

  it.each([250, 550])('removes the reset job and its credential after SMTP %i', async (status) => {
    const user = await buildUser(prisma, { password: 'test-only-placeholder' });
    const { worker } = app.get(SendResetPasswordEmailProcessor);
    if (status === 550) inbox.replies.push(550);
    try {
      const [job] = await Promise.all([
        nextJob(worker, status === 250 ? 'completed' : 'failed'),
        auth.resetUserPassword(user.email),
      ]);
      const queue = app.get<Queue>(getQueueToken(QUEUE_SEND_RESET_PASSWORD_EMAIL));
      expect(await queue.getJob(job.id)).toBeUndefined();
      expect(inbox.messages).toHaveLength(1);
      const code = await prisma.code.findFirstOrThrow({ where: { userId: user.id } });
      expect(inbox.messages[0].replace(/=\r\n/g, '')).toContain(
        `${homepageUrl}/auth/password-reset/${code.id}`,
      );
    } finally {
      await prisma.code.deleteMany({ where: { userId: user.id } });
      await prisma.user.deleteMany({ where: { id: user.id } });
    }
  });

  it('allows an immediate re-invite after a rejected invitation', async () => {
    const team = app.get(TeamService);
    const project = await buildProject(prisma);
    const inviter = await buildUser(prisma, { name: 'Ada' });
    const email = `${randomUUID()}@test.local`;
    const invite = () => team.inviteTeamMember(inviter.id, email, project.id, 'Guest', 'VIEWER');
    try {
      await buildSubscription(prisma, { projectId: project.id });
      inbox.replies.push(550);
      await expect(invite()).rejects.toMatchObject({ code: 'E0033' });
      await invite();
      const active = await prisma.invite.findFirstOrThrow({
        where: { projectId: project.id, email, deleted: false },
      });
      expect(inbox.messages).toHaveLength(2);
      expect(inbox.messages[1].replace(/=\r\n/g, '')).toContain(
        `${homepageUrl}/auth/invite/${active.code}`,
      );
    } finally {
      await teardownProject(prisma, project.id);
      await prisma.user.deleteMany({ where: { id: inviter.id } });
    }
  });

  it('keeps deletion verification enabled and clears the cooldown after rejection', async () => {
    const service = app.get(ProjectDeletionService);
    const project = await buildProject(prisma);
    const requester = { id: randomUUID(), email: 'owner@test.local' };
    try {
      inbox.replies.push(451);
      await expect(service.requestCode(project.id, requester)).rejects.toMatchObject({
        responseCode: 451,
      });
      expect((await service.getPreflight(project.id)).verification).toBe('EMAIL_CODE');
      await expect(service.requestCode(project.id, requester)).resolves.toEqual({ success: true });
      expect(inbox.messages).toHaveLength(2);
      expect(inbox.messages[1]).toContain('Verification code');
    } finally {
      await teardownProject(prisma, project.id);
    }
  });

  it('keeps notification failures local to the mail service', async () => {
    inbox.replies.push(550);
    await expect(
      app.get(EmailService).sendOrLog({
        template: 'webhook-auto-disabled',
        to: 'owner@test.local',
        ...renderWebhookAutoDisabledEmail({
          url: 'https://hooks.example.org/events',
          projectName: 'Acme',
          failingDays: 7,
          settingsUrl: `${homepageUrl}/project/p1/settings/webhooks/w1`,
        }),
      }),
    ).resolves.toBeUndefined();
    expect(inbox.messages).toHaveLength(1);
  });

  it('refuses to authenticate or send if auto cannot upgrade to TLS', async () => {
    const service = mailer({ EMAIL_USER: 'example', EMAIL_PASS: 'dummy-password' });
    try {
      await expect(
        service.send({
          template: 'verify-email',
          to: 'test@example.org',
          subject: 'Test',
          html: 'Test',
        }),
      ).rejects.toMatchObject({ category: 'permanent', code: 'ETLS' });
      expect(inbox.commands).toContain('STARTTLS');
      expect(inbox.commands).not.toContain('AUTH');
      expect(inbox.commands).not.toContain('MAIL');
      expect(inbox.messages).toHaveLength(0);
    } finally {
      service.onApplicationShutdown();
    }
  });
});
