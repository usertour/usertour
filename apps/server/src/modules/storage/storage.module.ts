import { Module } from '@nestjs/common';

import { StorageService } from './services/storage.service';

/** File storage drivers (S3 or local disk). No API of its own: the files module owns uploads. */
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
