/** How long the browser may PUT to an upload URL. */
export const UPLOAD_URL_TTL_SECONDS = 15 * 60;

/**
 * How long after createFileUpload an upload can still be completed. Longer
 * than the upload URL lives, so a slow upload still completes; far shorter
 * than ABANDONED_UPLOAD_AGE_MS, so the cleanup job never races a live upload.
 */
export const COMPLETE_UPLOAD_WINDOW_MS = 60 * 60 * 1000;

/** PENDING / PROCESSING rows older than this are abandoned; the cleanup job deletes them. */
export const ABANDONED_UPLOAD_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * The only Content-Type an upload URL accepts. Whatever the bytes are, a
 * pending object is then served as a download, never rendered: the bucket is
 * public, and this is what keeps an unverified upload inert.
 */
export const DIRECT_UPLOAD_CONTENT_TYPE = 'application/octet-stream';

/**
 * Sanitizing parses the whole SVG into a DOM whose peak memory is a large
 * multiple of the file, so bigger SVGs are refused whatever the purpose allows.
 */
export const MAX_SANITIZABLE_SVG_BYTES = 3 * 1024 * 1024;

/**
 * Published objects never change (a new upload gets a new id): browsers keep
 * them for a year, while CDNs keep them a day, so a deleted file leaves edge
 * caches within a day of the purge.
 */
export const PUBLISHED_FILE_CACHE_CONTROL = 'public, max-age=31536000, immutable, s-maxage=86400';
