import { Processor, WorkerHost } from '@nestjs/bullmq';

import { QUEUE_LEGACY_FILES_BACKFILL } from '../constants/legacy-files-backfill-queue.constant';
import { LegacyFilesBackfillService } from '../services/legacy-files-backfill.service';

/** Registers the files uploaded before files were tracked (once per installation). */
@Processor(QUEUE_LEGACY_FILES_BACKFILL)
export class LegacyFilesBackfillProcessor extends WorkerHost {
  constructor(private readonly backfill: LegacyFilesBackfillService) {
    super();
  }

  async process(): Promise<void> {
    await this.backfill.run();
  }
}
