export type UploadUrlOptions = {
  /** Signed: the browser must send exactly this Content-Type. */
  contentType: string;
  /** Signed: the browser must send exactly this many bytes. */
  contentLength: number;
  expiresInSeconds: number;
};
