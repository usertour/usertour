import { FileStorageService } from '@/modules/file-storage/services/file-storage.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class FileService {
  constructor(private readonly storage: FileStorageService) {}

  // The old mutation supplies no owner. Never infer ownership from the active project.
  createLegacyUpload(fileName: string) {
    return this.storage.signLegacyUpload(fileName);
  }
}
