import { Module } from '@nestjs/common';
import { S3Driver } from './drivers/s3.driver';
import { StorageDriver } from './drivers/storage-driver';
import { FileStorageService } from './services/file-storage.service';

@Module({
  providers: [FileStorageService, { provide: StorageDriver, useClass: S3Driver }],
  exports: [FileStorageService],
})
export class FileStorageModule {}
