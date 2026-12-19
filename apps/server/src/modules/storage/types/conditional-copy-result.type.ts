/**
 * - `copied`: the target now holds the source as it was at `etag`.
 * - `source-changed`: the source no longer has that ETag (or is gone); nothing was copied.
 * - `unsupported`: the backend can't copy conditionally; nothing was copied.
 */
export type ConditionalCopyResult = 'copied' | 'source-changed' | 'unsupported';
