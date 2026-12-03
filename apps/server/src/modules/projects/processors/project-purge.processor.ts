import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE_PROJECT_PURGE } from '../constants/project-purge-queue.constant';
import { ProjectPurgeService } from '../services/project-purge.service';

/** Hard-deletes projects whose post-delete grace period is over (hourly). */
@Processor(QUEUE_PROJECT_PURGE)
export class ProjectPurgeProcessor extends WorkerHost {
  private readonly logger = new Logger(ProjectPurgeProcessor.name);

  constructor(private readonly purgeService: ProjectPurgeService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const count = await this.purgeService.purgeExpired();
    if (count > 0) {
      this.logger.log(`Purged ${count} deleted project(s)`);
    }
  }
}
