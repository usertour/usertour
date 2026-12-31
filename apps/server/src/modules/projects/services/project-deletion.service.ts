import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Role } from '@prisma/client';
import { renderProjectDeletedEmail, renderProjectDeletionCodeEmail } from '@usertour/emails';
import { PrismaService } from 'nestjs-prisma';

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
import { RedisService } from '@/modules/common/services/redis.service';
import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import { EmailService } from '@/modules/email/services/email.service';

import { BILLING_SUBSCRIPTION_STATUSES } from '../constants/project-deletion.constant';
import { PROJECT_DELETED } from '../constants/project-deleted.constant';
import type { ProjectDeletedPayload } from '../types/project-deleted-payload.type';
import {
  type ProjectDeletionBlocker,
  ProjectDeletionBlockerType,
  type ProjectDeletionPreflight,
  ProjectDeletionVerification,
} from '../types/project-deletion-preflight.type';

const CODE_TTL_SECONDS = 15 * 60;
const CODE_COOLDOWN_SECONDS = 60;
const MAX_CODE_ATTEMPTS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

type Requester = { id: string; email: string; name?: string | null };

type DeleteProjectInput = {
  verificationCode?: string | null;
  confirmText?: string | null;
};

/**
 * OWNER-initiated project deletion. The delete is soft: the row is stamped
 * (deletedAt / purgeAfter) and every entry point stops resolving it at once,
 * then ProjectPurgeService removes the data after the grace period.
 */
@Injectable()
export class ProjectDeletionService {
  private readonly logger = new Logger(ProjectDeletionService.name);
  private readonly graceDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly emailService: EmailService,
    private readonly eventEmitter: EventEmitter2,
    private readonly configService: ConfigService,
  ) {
    this.graceDays = configService.get<number>('projects.deletionGraceDays');
  }

  async getPreflight(projectId: string): Promise<ProjectDeletionPreflight> {
    this.assertEnabled();
    const project = await this.findLiveProject(projectId);
    const environments = await this.prisma.environment.findMany({
      where: { projectId, deleted: false },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
    });
    const { blockers, cancelAt } = await this.inspectSubscription(project.subscriptionId);

    return {
      projectName: project.name,
      environments,
      blockers,
      verification: this.verificationMode(),
      subscriptionCancelAt: cancelAt,
      gracePeriodDays: this.graceDays,
    };
  }

  async requestCode(projectId: string, requester: Requester): Promise<{ success: boolean }> {
    this.assertEnabled();
    if (this.verificationMode() !== ProjectDeletionVerification.EMAIL_CODE) {
      throw new ParamsError('Email is not configured; confirm with the project name instead');
    }
    const project = await this.findLiveProject(projectId);
    await this.assertNotBlocked(project.subscriptionId);

    const keys = this.codeKeys(projectId, requester.id);
    const hits = await this.redis.incrWithExpire(keys.cooldown, CODE_COOLDOWN_SECONDS);
    if (hits > 1) {
      throw new ProjectDeletionCodeCooldownError();
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    // A new code replaces the previous one and resets its attempt budget.
    await this.redis.setex(keys.code, CODE_TTL_SECONDS, this.hashCode(keys.salt, code));
    await this.redis.del(keys.attempts);

    try {
      await this.emailService.send({
        template: 'project-deletion-code',
        to: requester.email,
        ...renderProjectDeletionCodeEmail({
          code,
          projectName: project.name,
          expiresInMinutes: CODE_TTL_SECONDS / 60,
        }),
      });
    } catch (error) {
      // An unsent code must not linger as valid, and the owner should be able
      // to retry right away rather than wait out the cooldown.
      await this.redis.del([keys.code, keys.cooldown]);
      this.logger.error({
        event: 'email.project_deletion_code.rollback',
        template: 'project-deletion-code',
        projectId,
        ...(error instanceof EmailDeliveryError
          ? { category: error.category, code: error.code }
          : { errorName: error instanceof Error ? error.name : 'UnknownError' }),
      });
      throw error;
    }

    return { success: true };
  }

  async deleteProject(
    projectId: string,
    requester: Requester,
    input: DeleteProjectInput,
  ): Promise<{ success: boolean }> {
    this.assertEnabled();
    const project = await this.findLiveProject(projectId);
    const { cancelAt } = await this.assertNotBlocked(project.subscriptionId);

    if (this.verificationMode() === ProjectDeletionVerification.EMAIL_CODE) {
      await this.consumeCode(projectId, requester.id, input.verificationCode);
    } else {
      // An empty confirmation never counts, even for a blank-named project:
      // as in the dialog, which keeps the button off until something is typed.
      const typed = (input.confirmText ?? '').trim();
      if (typed === '' || typed !== project.name.trim()) {
        throw new ProjectNameMismatchError();
      }
    }

    const now = new Date();
    const purgeAfter = new Date(now.getTime() + this.graceDays * DAY_MS);
    const environmentIds = await this.prisma.$transaction(async (tx) => {
      // Guarded on deletedAt so two concurrent deletes stamp the row once.
      const { count } = await tx.project.updateMany({
        where: { id: projectId, deletedAt: null },
        data: {
          deletedAt: now,
          deletedByUserId: requester.id,
          purgeAfter,
          // Frees the instance-license seat for another project right away.
          usesInstanceLicense: false,
        },
      });
      if (count === 0) {
        throw new ProjectNotFoundError();
      }

      await tx.invite.updateMany({
        where: { projectId, deleted: false },
        data: { deleted: true },
      });

      // OAuth apps connected to this project lose access now: revoke the
      // grants, kill the access tokens they issued, drop pending codes.
      const grants = await tx.oAuthGrant.findMany({
        where: { projectId, revokedAt: null },
        select: { id: true },
      });
      const grantIds = grants.map((grant) => grant.id);
      if (grantIds.length > 0) {
        await tx.apiToken.updateMany({
          where: { oauthGrantId: { in: grantIds } },
          data: { isActive: false },
        });
        await tx.oAuthGrant.updateMany({
          where: { id: { in: grantIds } },
          data: { revokedAt: now, hashedRefreshToken: null, previousHashedRefreshToken: null },
        });
      }
      await tx.oAuthAuthorizationCode.deleteMany({ where: { projectId } });

      await this.moveActiveProjectAway(tx, projectId);

      const environments = await tx.environment.findMany({
        where: { projectId },
        select: { id: true },
      });
      return environments.map((environment) => environment.id);
    });

    this.logger.log(`Project ${projectId} deleted by user ${requester.id}`);
    this.eventEmitter.emit(PROJECT_DELETED, {
      projectId,
      environmentIds,
    } satisfies ProjectDeletedPayload);
    // Not awaited: the delete is done whether or not the mail goes out.
    void this.notifyDeleted({
      projectId,
      projectName: project.name,
      requester,
      deletedAt: now,
      purgeAfter,
      subscriptionCancellationScheduled: cancelAt !== null,
    });

    return { success: true };
  }

  /**
   * Tells the project's OWNER and ADMINs that it was deleted, by whom, and
   * when its data goes. Memberships last until the purge, so they are still
   * there to read. Never throws.
   */
  private async notifyDeleted(input: {
    projectId: string;
    projectName: string;
    requester: Requester;
    deletedAt: Date;
    purgeAfter: Date;
    subscriptionCancellationScheduled: boolean;
  }): Promise<void> {
    const {
      projectId,
      projectName,
      requester,
      deletedAt,
      purgeAfter,
      subscriptionCancellationScheduled,
    } = input;
    if (!this.emailService.isConfigured) {
      return;
    }
    try {
      const managers = await this.prisma.userOnProject.findMany({
        where: { projectId, role: { in: [Role.OWNER, Role.ADMIN] } },
        select: { user: { select: { email: true } } },
      });
      const recipients = new Set([requester.email]);
      for (const { user } of managers) {
        if (user?.email) {
          recipients.add(user.email);
        }
      }

      const rendered = renderProjectDeletedEmail({
        projectName,
        deletedBy: requester.name ? `${requester.name} (${requester.email})` : requester.email,
        deletedAt,
        purgeAfter,
        subscriptionCancellationScheduled,
      });
      await Promise.all(
        [...recipients].map((to) =>
          this.emailService.sendOrLog({ template: 'project-deleted', to, ...rendered }),
        ),
      );
    } catch (error) {
      this.logger.error({
        event: 'email.project_deleted.notify_failed',
        template: 'project-deleted',
        projectId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  /**
   * Members whose active project is the deleted one land on their most recent
   * other live project, so the next page load doesn't point at a dead project.
   */
  private async moveActiveProjectAway(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    projectId: string,
  ) {
    const active = await tx.userOnProject.findMany({
      where: { projectId, actived: true },
      select: { userId: true },
    });
    await tx.userOnProject.updateMany({
      where: { projectId, actived: true },
      data: { actived: false },
    });
    for (const { userId } of active) {
      const next = await tx.userOnProject.findFirst({
        where: { userId, projectId: { not: projectId }, project: { deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (next) {
        await tx.userOnProject.update({ where: { id: next.id }, data: { actived: true } });
      }
    }
  }

  private async consumeCode(projectId: string, userId: string, code?: string | null) {
    const keys = this.codeKeys(projectId, userId);
    const stored = await this.redis.get(keys.code);
    if (!stored) {
      throw new InvalidProjectDeletionCodeError();
    }

    const attempts = await this.redis.incrWithExpire(keys.attempts, CODE_TTL_SECONDS);
    const candidate = this.hashCode(keys.salt, (code ?? '').trim());
    if (!this.hashesMatch(stored, candidate)) {
      if (attempts >= MAX_CODE_ATTEMPTS) {
        await this.redis.del([keys.code, keys.attempts]);
        throw new TooManyProjectDeletionAttemptsError();
      }
      throw new InvalidProjectDeletionCodeError();
    }

    // Single use: whoever removes the key owns the code, so a replayed
    // request racing this one fails here.
    const removed = await this.redis.getClient().del(keys.code);
    await this.redis.del(keys.attempts);
    if (removed === 0) {
      throw new InvalidProjectDeletionCodeError();
    }
  }

  /** Read per call so a test can flip the switch on a running app. */
  private assertEnabled() {
    if (this.configService.get<boolean>('projects.deletionEnabled') === false) {
      throw new ProjectDeletionDisabledError();
    }
  }

  private async findLiveProject(projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      select: { id: true, name: true, subscriptionId: true },
    });
    if (!project) {
      throw new ProjectNotFoundError();
    }
    return project;
  }

  private async assertNotBlocked(subscriptionId: string | null) {
    const inspection = await this.inspectSubscription(subscriptionId);
    if (inspection.blockers.length > 0) {
      throw new ProjectHasActiveSubscriptionError();
    }
    return inspection;
  }

  /**
   * A subscription that still renews blocks the delete: the OWNER cancels it
   * in billing first. One already scheduled to cancel (cancelAt) does not; the
   * delete ends it immediately.
   */
  private async inspectSubscription(subscriptionId: string | null): Promise<{
    blockers: ProjectDeletionBlocker[];
    cancelAt: Date | null;
  }> {
    if (!subscriptionId) {
      return { blockers: [], cancelAt: null };
    }
    const subscription = await this.prisma.subscription.findUnique({
      where: { subscriptionId },
      select: { status: true, cancelAt: true, planType: true, interval: true },
    });
    if (!subscription || !BILLING_SUBSCRIPTION_STATUSES.includes(subscription.status)) {
      return { blockers: [], cancelAt: null };
    }
    if (subscription.cancelAt) {
      return { blockers: [], cancelAt: subscription.cancelAt };
    }
    return {
      blockers: [
        {
          type: ProjectDeletionBlockerType.ACTIVE_SUBSCRIPTION,
          planType: subscription.planType,
          interval: subscription.interval,
        },
      ],
      cancelAt: null,
    };
  }

  private verificationMode(): ProjectDeletionVerification {
    return this.emailService.isConfigured
      ? ProjectDeletionVerification.EMAIL_CODE
      : ProjectDeletionVerification.TYPE_NAME;
  }

  private codeKeys(projectId: string, userId: string) {
    const scope = `${projectId}:${userId}`;
    return {
      salt: scope,
      code: `project-deletion:code:${scope}`,
      attempts: `project-deletion:attempts:${scope}`,
      cooldown: `project-deletion:cooldown:${scope}`,
    };
  }

  private hashCode(salt: string, code: string): string {
    return createHash('sha256').update(`${salt}:${code}`).digest('hex');
  }

  private hashesMatch(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
