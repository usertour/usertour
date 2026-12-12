import type { FilePurpose } from '@prisma/client';

export type FileUploadRequest = {
  projectId?: string;
  purpose: FilePurpose;
  fileName: string;
  size: number;
  mimeType: string;
};
