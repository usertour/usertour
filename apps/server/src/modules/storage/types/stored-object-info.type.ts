export type StoredObjectInfo = {
  /** Whole object size in bytes. */
  size: number;
  /** Version tag for conditional copies; undefined on backends without one. */
  etag?: string;
  contentType?: string;
};
