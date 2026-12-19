import type { FilePurpose } from '@usertour/types';

/** What the browser declares before uploading; verified again once the bytes arrive. */
export type NewFileUpload = {
  projectId: string;
  purpose: FilePurpose;
  /** Declared type: must be an allowed image type. The stored type is sniffed. */
  contentType: string;
  /** Exact byte count the upload must have. */
  size: number;
};
