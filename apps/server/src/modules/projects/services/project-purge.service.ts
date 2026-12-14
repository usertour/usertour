import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { PrismaService } from 'nestjs-prisma';

import type { Config } from '@/modules/common/types/config.type';
import { ENVIRONMENT_DELETING } from '@/modules/environments/constants/environment-deleting.constant';
import type { EnvironmentDeletingPayload } from '@/modules/environments/types/environment-deleting-payload.type';
import { isLegacyBackfillComplete } from '@/modules/storage/utils/legacy-backfill-scope.util';

import { QUEUE_PROJECT_PURGE } from '../constants/project-purge-queue.constant';
import { PROJECT_PURGING } from '../constants/project-purging.constant';
import type { ProjectPurgingPayload } from '../types/project-purging-payload.type';

const BATCH_SIZE = 5000;
/** Bounds one run; the hourly job picks up whatever is left. */
const MAX_PROJECTS_PER_RUN = 10;
/** A failed purge waits this long, about one run, before it is tried again. */
const PURGE_RETRY_DELAY_MS = 60 * 60 * 1000;

type IdRow = { id: string };

/**
 * Hard-deletes soft-deleted projects once their grace period is over.
 *
 * Not transactional — a project's analytics can be millions of rows — but
 * re-entrant: every step is a delete-where that is a no-op once done, and the
 * project row (still stamped deletedAt, so unreachable) goes last. A run that
 * dies half-way is finished by the next one.
 */
@Injectable()
export class ProjectPurgeService implements OnModuleInit {
  private readonly logger = new Logger(ProjectPurgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly configService: ConfigService,
    @InjectQueue(QUEUE_PROJECT_PURGE) private readonly purgeQueue: Queue,
  ) {}

  // Same cron pattern as the other maintenance jobs: BullMQ repeatable with a
  // fixed jobId so it fires once per cluster; scheduling failure must not
  // block app boot.
  async onModuleInit() {
    try {
      await this.purgeQueue.add(
        'purge-deleted-projects',
        {},
        {
          repeat: { pattern: '15 * * * *' }, // hourly at :15
          jobId: 'purge-deleted-projects',
          removeOnComplete: true,
          removeOnFail: false,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        },
      );
    } catch (error) {
      this.logger.error(`Failed to schedule project purge job: ${error}`);
    }
  }

  async purgeExpired(now: Date = new Date()): Promise<number> {
    // A project still attached to a subscription may still bill: the
    // subscription sweep ends that first, and only then is it due here.
    // Filtering it in the query keeps it from taking a slot of the run.
    const due = await this.prisma.project.findMany({
      where: { deletedAt: { not: null }, purgeAfter: { lte: now }, subscriptionId: null },
      select: { id: true },
      orderBy: { purgeAfter: 'asc' },
      take: MAX_PROJECTS_PER_RUN,
    });
    if (due.length > 0 && (await this.waitingForLegacyFiles())) {
      this.logger.warn(
        `${due.length} deleted project(s) are due for purge, but purges wait until the legacy file backfill has finished (STORAGE_LEGACY_BACKFILL=${this.legacyBackfillMode()}).`,
      );
      return 0;
    }

    let purged = 0;
    for (const project of due) {
      try {
        await this.purgeProject(project.id);
        purged++;
      } catch (error) {
        this.logger.error(`Failed to purge project ${project.id}`, error as Error);
        // Retry it behind the projects already due, so one that keeps failing
        // can't hold the head of the queue.
        await this.prisma.project
          .updateMany({
            where: { id: project.id, deletedAt: { not: null } },
            data: { purgeAfter: new Date(now.getTime() + PURGE_RETRY_DELAY_MS) },
          })
          .catch((retryError) =>
            this.logger.error(
              `Failed to reschedule the purge of project ${project.id}`,
              retryError as Error,
            ),
          );
      }
    }
    return purged;
  }

  async purgeProject(projectId: string): Promise<void> {
    const prisma = this.prisma;
    // Only ever purge a soft-deleted project. Once the row is gone this is a
    // no-op, so a rerun after an interrupted or overlapping run is harmless.
    const project = await prisma.project.findFirst({
      where: { id: projectId, deletedAt: { not: null } },
      select: { id: true },
    });
    if (!project) {
      return;
    }

    const envIds = (
      await prisma.environment.findMany({ where: { projectId }, select: { id: true } })
    ).map((row) => row.id);

    // CRM connections own state outside our database (provider grants,
    // change subscriptions); their owners tear it down before the rows go.
    for (const environmentId of envIds) {
      try {
        await this.eventEmitter.emitAsync(ENVIRONMENT_DELETING, {
          environmentId,
        } satisfies EnvironmentDeletingPayload);
      } catch (error) {
        this.logger.error(
          `Teardown of environment ${environmentId} failed during purge of ${projectId}`,
          error as Error,
        );
      }
    }

    // Files in object storage. Before the content tree: the files module
    // reads it to find files uploaded before files were tracked. Not caught —
    // a file left behind would outlive the project, so the purge is retried.
    await this.eventEmitter.emitAsync(PROJECT_PURGING, {
      projectId,
    } satisfies ProjectPurgingPayload);

    const contentIds = (
      await prisma.content.findMany({
        where: { OR: [{ projectId }, { environmentId: { in: envIds } }] },
        select: { id: true },
      })
    ).map((row) => row.id);
    const segmentIds = (
      await prisma.segment.findMany({
        where: { OR: [{ projectId }, { environmentId: { in: envIds } }] },
        select: { id: true },
      })
    ).map((row) => row.id);
    const inEnvs = { environmentId: { in: envIds } };
    const select = { id: true } as const;

    // Analytics, leaves first.
    await prisma.attributeOnEvent.deleteMany({
      where: { OR: [{ event: { projectId } }, { attribute: { projectId } }] },
    });
    await this.batched(
      (n) =>
        prisma.bizAnswer.findMany({
          where: { OR: [{ contentId: { in: contentIds } }, inEnvs] },
          select,
          take: n,
        }),
      (ids) => prisma.bizAnswer.deleteMany({ where: { id: { in: ids } } }),
    );
    await this.batched(
      (n) =>
        prisma.bizEvent.findMany({
          where: { OR: [{ bizUser: inEnvs }, { event: { projectId } }] },
          select,
          take: n,
        }),
      (ids) => prisma.bizEvent.deleteMany({ where: { id: { in: ids } } }),
    );
    await this.batched(
      (n) => prisma.bizAnnouncementSeen.findMany({ where: { bizUser: inEnvs }, select, take: n }),
      (ids) => prisma.bizAnnouncementSeen.deleteMany({ where: { id: { in: ids } } }),
    );
    await this.batched(
      (n) =>
        prisma.bizSession.findMany({
          where: { OR: [{ contentId: { in: contentIds } }, inEnvs, { bizUser: inEnvs }] },
          select,
          take: n,
        }),
      (ids) => prisma.bizSession.deleteMany({ where: { id: { in: ids } } }),
    );
    await this.batched(
      (n) =>
        prisma.bizUserOnSegment.findMany({
          where: { OR: [{ segmentId: { in: segmentIds } }, { bizUser: inEnvs }] },
          select,
          take: n,
        }),
      (ids) => prisma.bizUserOnSegment.deleteMany({ where: { id: { in: ids } } }),
    );
    await this.batched(
      (n) =>
        prisma.bizCompanyOnSegment.findMany({
          where: { OR: [{ segmentId: { in: segmentIds } }, { bizCompany: inEnvs }] },
          select,
          take: n,
        }),
      (ids) => prisma.bizCompanyOnSegment.deleteMany({ where: { id: { in: ids } } }),
    );
    await this.batched(
      (n) =>
        prisma.bizUserOnCompany.findMany({
          where: { OR: [{ bizUser: inEnvs }, { bizCompany: inEnvs }] },
          select,
          take: n,
        }),
      (ids) => prisma.bizUserOnCompany.deleteMany({ where: { id: { in: ids } } }),
    );
    // BizUser points at BizCompany, so users go first.
    await this.batched(
      (n) => prisma.bizUser.findMany({ where: inEnvs, select, take: n }),
      (ids) => prisma.bizUser.deleteMany({ where: { id: { in: ids } } }),
    );
    await this.batched(
      (n) => prisma.bizCompany.findMany({ where: inEnvs, select, take: n }),
      (ids) => prisma.bizCompany.deleteMany({ where: { id: { in: ids } } }),
    );

    // Outbound: messages cascade their deliveries; integrations cascade their
    // mappings, runs and links.
    await this.batched(
      (n) => prisma.outboundMessage.findMany({ where: inEnvs, select, take: n }),
      (ids) => prisma.outboundMessage.deleteMany({ where: { id: { in: ids } } }),
    );
    await prisma.webhook.deleteMany({ where: inEnvs });
    await prisma.integrationSyncedSegment.deleteMany({
      where: { OR: [{ integration: inEnvs }, { segmentId: { in: segmentIds } }] },
    });
    await prisma.integration.deleteMany({ where: inEnvs });
    await prisma.accessToken.deleteMany({ where: inEnvs });
    await prisma.environmentSigningSecret.deleteMany({ where: inEnvs });

    // Content tree. Content's edited/published version pointers are SET NULL
    // on delete, so versions can go before their content.
    const ofProjectVersions = { version: { contentId: { in: contentIds } } };
    await this.batched(
      (n) => prisma.step.findMany({ where: ofProjectVersions, select, take: n }),
      (ids) => prisma.step.deleteMany({ where: { id: { in: ids } } }),
    );
    await prisma.versionOnLocalization.deleteMany({
      where: { OR: [ofProjectVersions, { localization: { projectId } }] },
    });
    await prisma.contentOnEnvironment.deleteMany({
      where: { OR: [{ contentId: { in: contentIds } }, inEnvs] },
    });
    await this.batched(
      (n) => prisma.version.findMany({ where: { contentId: { in: contentIds } }, select, take: n }),
      (ids) => prisma.version.deleteMany({ where: { id: { in: ids } } }),
    );
    await prisma.content.deleteMany({ where: { id: { in: contentIds } } });

    await prisma.segment.deleteMany({ where: { id: { in: segmentIds } } });
    await prisma.localization.deleteMany({ where: { projectId } });
    await prisma.event.deleteMany({ where: { projectId } });
    await prisma.theme.deleteMany({ where: { projectId } });
    await prisma.attribute.deleteMany({ where: { projectId } });
    await prisma.environment.deleteMany({ where: { projectId } });
    await prisma.invite.deleteMany({ where: { projectId } });

    // OAuth: tokens issued through the project's grants, then the grants.
    const grantIds = (
      await prisma.oAuthGrant.findMany({ where: { projectId }, select: { id: true } })
    ).map((row) => row.id);
    if (grantIds.length > 0) {
      await prisma.apiToken.deleteMany({ where: { oauthGrantId: { in: grantIds } } });
    }
    await prisma.oAuthGrant.deleteMany({ where: { projectId } });
    await prisma.oAuthAuthorizationCode.deleteMany({ where: { projectId } });

    await prisma.checkoutSession.deleteMany({ where: { projectId } });
    await prisma.subscription.deleteMany({ where: { projectId } });

    // The delete entry itself survives: it is the lasting record of who
    // deleted the project and when.
    await this.batched(
      (n) =>
        prisma.auditLog.findMany({
          where: { projectId, NOT: { resourceType: 'project', action: 'delete' } },
          select,
          take: n,
        }),
      (ids) => prisma.auditLog.deleteMany({ where: { id: { in: ids } } }),
    );

    // Memberships, project API key links and SSO config cascade.
    await prisma.project.deleteMany({ where: { id: projectId } });
    this.logger.log(`Purged project ${projectId}`);
  }

  /**
   * Whether purges must wait for the legacy file backfill (ADR 0024). A file
   * uploaded before files were tracked may be used by several projects, and
   * a purge deletes it with the last project that has a row for it — safe
   * only once every project's legacy files have rows. Purging later is
   * harmless: the project is already gone for its users. With the backfill
   * off, purges go ahead and never delete legacy files.
   */
  private async waitingForLegacyFiles(): Promise<boolean> {
    if (this.legacyBackfillMode() === 'off') {
      return false;
    }
    const storage = this.configService.get<Config['storage']>('storage');
    if (!storage || storage.type !== 's3') {
      return false;
    }
    const setting = await this.prisma.instanceSetting.findUnique({
      where: { key: 'instance' },
      select: { legacyFilesBackfilledAt: true, legacyFilesBackfilledScope: true },
    });
    return !isLegacyBackfillComplete(storage, setting);
  }

  private legacyBackfillMode(): Config['storage']['legacyBackfill'] {
    return this.configService.get<Config['storage']['legacyBackfill']>(
      'storage.legacyBackfill',
    ) as Config['storage']['legacyBackfill'];
  }

  /** Deletes in id batches so one statement never locks millions of rows. */
  private async batched(
    find: (take: number) => Promise<IdRow[]>,
    remove: (ids: string[]) => Promise<{ count: number }>,
  ): Promise<number> {
    let total = 0;
    for (;;) {
      const rows = await find(BATCH_SIZE);
      if (rows.length === 0) {
        return total;
      }
      const { count } = await remove(rows.map((row) => row.id));
      total += count;
      if (rows.length < BATCH_SIZE || count === 0) {
        return total;
      }
    }
  }
}
