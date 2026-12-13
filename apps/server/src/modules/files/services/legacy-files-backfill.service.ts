import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UPLOAD_IMAGE_MIME_TYPES } from '@usertour/constants';
import { Queue } from 'bullmq';
import { PrismaService } from 'nestjs-prisma';

import { StorageUnavailableError } from '@/modules/common/errors/errors';
import type { Config } from '@/modules/common/types/config.type';
import { StorageService } from '@/modules/storage/services/storage.service';

import {
  LEGACY_FILES_BACKFILL_JOB,
  QUEUE_LEGACY_FILES_BACKFILL,
} from '../constants/legacy-files-backfill-queue.constant';
import type { LegacyFilesReport } from '../types/legacy-files-report.type';
import { LegacyFilesService } from './legacy-files.service';

/** How many keys of each kind the report log lists. */
const LOGGED_KEYS = 20;

const IMAGE_TYPES: ReadonlySet<string> = new Set(UPLOAD_IMAGE_MIME_TYPES);

type BackfillMode = Exclude<Config['storage']['legacyBackfill'], 'off'>;

/** The `{uuid}` folder of a legacy key. */
const legacyFolder = (key: string) => key.slice(0, key.indexOf('/'));

/**
 * Registers every legacy file once per installation (ADR 0024), so a project
 * purge can tell whether another project still uses one. Until it has
 * finished, project purges wait. STORAGE_LEGACY_BACKFILL=report only logs
 * what it would register; off never runs it.
 */
@Injectable()
export class LegacyFilesBackfillService implements OnModuleInit {
  private readonly logger = new Logger(LegacyFilesBackfillService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly storage: StorageService,
    private readonly legacyFiles: LegacyFilesService,
    @InjectQueue(QUEUE_LEGACY_FILES_BACKFILL) private readonly backfillQueue: Queue,
  ) {}

  // A one-off job rather than work at boot: it may take a while, and the
  // fixed job id keeps replicas booting together from running it twice. A
  // job that keeps failing is dropped and queued again at the next boot.
  async onModuleInit() {
    if (this.mode() === 'off') {
      return;
    }
    try {
      if (await this.isComplete()) {
        return;
      }
      await this.backfillQueue.add(
        LEGACY_FILES_BACKFILL_JOB,
        {},
        {
          jobId: LEGACY_FILES_BACKFILL_JOB,
          attempts: 5,
          backoff: { type: 'exponential', delay: 60_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (error) {
      this.logger.error(`Failed to schedule the legacy file backfill: ${error}`);
    }
  }

  /** The job: backfills unless that already happened or is turned off. */
  async run(): Promise<void> {
    const mode = this.mode();
    if (mode === 'off' || (await this.isComplete())) {
      return;
    }
    const report = await this.backfill(mode);
    this.log(mode, report);
    if (mode === 'auto') {
      const now = new Date();
      await this.prisma.instanceSetting.upsert({
        where: { key: 'instance' },
        create: { legacyFilesBackfilledAt: now },
        update: { legacyFilesBackfilledAt: now },
      });
    }
  }

  /**
   * Finds every legacy file in project data and registers the ones whose
   * object exists (auto), or only reports them (report). Rerunning is safe:
   * existing rows are kept.
   */
  async backfill(mode: BackfillMode): Promise<LegacyFilesReport> {
    const uses = await this.legacyFiles.findUses();
    if (uses.size > 0 && !this.storage.isEnabled()) {
      throw new StorageUnavailableError();
    }
    const objects = await this.legacyFiles.inspect(uses.keys());
    // Each old upload had a folder of its own holding one object, and one
    // URL may give a few candidate keys in that folder. An upload is missing
    // only when none of them exists; it is listed once, by its longest key.
    const foundFolders = new Set<string>();
    for (const [key, object] of objects) {
      if (object) {
        foundFolders.add(legacyFolder(key));
      }
    }
    const missing = new Map<string, string>();

    const projects = new Set<string>();
    const report: LegacyFilesReport = {
      projects: 0,
      keys: 0,
      references: 0,
      bytes: 0,
      sharedKeys: [],
      missingKeys: [],
      nonImageKeys: [],
      registered: 0,
    };
    for (const [key, projectIds] of uses) {
      const object = objects.get(key);
      if (!object) {
        const folder = legacyFolder(key);
        if (!foundFolders.has(folder) && (missing.get(folder)?.length ?? 0) < key.length) {
          missing.set(folder, key);
        }
        continue;
      }
      report.keys++;
      report.references += projectIds.size;
      report.bytes += object.size;
      for (const projectId of projectIds) {
        projects.add(projectId);
      }
      if (projectIds.size > 1) {
        report.sharedKeys.push({ key, projects: projectIds.size });
      }
      if (!IMAGE_TYPES.has(object.contentType ?? '')) {
        report.nonImageKeys.push(key);
      }
    }
    report.projects = projects.size;
    report.missingKeys = [...missing.values()];
    report.sharedKeys.sort((a, b) => b.projects - a.projects);
    if (mode === 'auto') {
      report.registered = await this.legacyFiles.register(uses, objects);
    }
    return report;
  }

  private log(mode: BackfillMode, report: LegacyFilesReport) {
    const listed = (keys: string[]) =>
      keys.length > LOGGED_KEYS
        ? `${keys.slice(0, LOGGED_KEYS).join(', ')}, … (${keys.length - LOGGED_KEYS} more)`
        : keys.join(', ');
    const lines = [
      `Legacy files (STORAGE_LEGACY_BACKFILL=${mode}): ${report.keys} file(s) used by ${report.projects} project(s), ${report.references} use(s), ${report.bytes} bytes; ${report.sharedKeys.length} used by several projects, ${report.missingKeys.length} missing, ${report.nonImageKeys.length} not an image type. ${mode === 'auto' ? `Registered ${report.registered} row(s); project purges can proceed.` : 'Nothing registered; project purges keep waiting until this runs with auto.'}`,
    ];
    if (report.sharedKeys.length > 0) {
      lines.push(
        `Used by several projects: ${listed(report.sharedKeys.map(({ key, projects }) => `${key} (${projects})`))}`,
      );
    }
    if (report.missingKeys.length > 0) {
      lines.push(`Missing (skipped): ${listed(report.missingKeys)}`);
    }
    if (report.nonImageKeys.length > 0) {
      lines.push(`Not an image type: ${listed(report.nonImageKeys)}`);
    }
    this.logger.log(lines.join('\n'));
  }

  private async isComplete(): Promise<boolean> {
    const setting = await this.prisma.instanceSetting.findUnique({
      where: { key: 'instance' },
      select: { legacyFilesBackfilledAt: true },
    });
    return Boolean(setting?.legacyFilesBackfilledAt);
  }

  private mode(): Config['storage']['legacyBackfill'] {
    return this.configService.get<Config['storage']['legacyBackfill']>(
      'storage.legacyBackfill',
    ) as Config['storage']['legacyBackfill'];
  }
}
