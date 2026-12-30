import type { FilePurpose, UserFilePurpose } from '@usertour/types';

/** What the browser declares before uploading. The server verifies the bytes on completion. */
type UploadDetails = {
  contentType: string;
  size: number;
};

export type NewFileUpload = UploadDetails & {
  projectId: string;
  purpose: FilePurpose;
};

/** The authenticated account supplies the owner. */
export type NewUserFileUpload = UploadDetails & {
  purpose: UserFilePurpose;
};
