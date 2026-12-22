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
 * Showing an image takes about 4 bytes per pixel whatever the file size: a
 * PNG of a few kilobytes can claim gigapixels and make every browser that
 * shows it allocate gigabytes. 50 megapixels still takes a full-size photo
 * from a 48–50 MP phone camera.
 */
export const MAX_IMAGE_PIXELS = 50_000_000;

/**
 * How much of an upload is read before deciding how to publish it. Enough
 * for the type and, for nearly every file, the dimensions: a JPEG's frame
 * header follows its metadata, which rarely passes 64 KiB. When it does,
 * the whole file is read.
 */
export const INSPECT_BYTES = 64 * 1024;

/**
 * Published objects never change (a new upload gets a new id): browsers keep
 * them for a year, while CDNs keep them a day, so a deleted file leaves edge
 * caches within a day of the purge.
 */
export const PUBLISHED_FILE_CACHE_CONTROL = 'public, max-age=31536000, immutable, s-maxage=86400';
