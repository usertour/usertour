/**
 * Object metadata. The S3 driver stores it with the object and the bucket or
 * CDN serves it; the local driver keeps only the bytes, and the route serving
 * local files sets the headers itself.
 */
export type WriteObjectOptions = {
  contentType: string;
  /** Exact byte length; a body of any other length fails the write. */
  contentLength?: number;
  cacheControl?: string;
  contentDisposition?: string;
};
