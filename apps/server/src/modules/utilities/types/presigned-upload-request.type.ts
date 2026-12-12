/** Legacy upload input retained for older dashboard clients. */
export type PresignedUploadRequest = {
  fileName: string;
  contentType?: string;
  storageType: string;
};
