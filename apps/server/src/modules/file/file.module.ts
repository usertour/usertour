import { FileStorageModule } from '@/modules/file-storage/file-storage.module';
import { Module } from '@nestjs/common';
import { FileService } from './services/file.service';

@Module({
  imports: [FileStorageModule],
  providers: [FileService],
  exports: [FileService],
})
export class FileModule {}
