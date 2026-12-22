const MAX_KEY_BYTES = 1024;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f\\]/;

const invalid = (what: string, value: string, reason: string) =>
  new Error(`Invalid storage ${what} ${JSON.stringify(value)}: ${reason}`);

const checkSegments = (what: string, value: string, segments: string[]) => {
  if (!value) {
    throw invalid(what, value, 'empty');
  }
  if (Buffer.byteLength(value) > MAX_KEY_BYTES) {
    throw invalid(what, value, `longer than ${MAX_KEY_BYTES} bytes`);
  }
  if (FORBIDDEN_CHARACTERS.test(value)) {
    throw invalid(what, value, 'contains a backslash or control character');
  }
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw invalid(what, value, 'has an empty, "." or ".." path segment');
    }
  }
};

/**
 * Rejects keys that could leave the storage root or alias another key:
 * absolute paths, empty / `.` / `..` segments, backslashes and control
 * characters. Keys come from our own code, but legacy keys embed the file
 * name the user uploaded, so the S3 driver accepts any other character.
 */
export const assertStorageKey = (key: string): void => {
  checkSegments('key', key, key.split('/'));
};

/**
 * A key prefix for bulk deletes: the same rules as a key, except that it may
 * end with `/`. Never empty, so a bug can't turn into "delete everything".
 */
export const assertStoragePrefix = (prefix: string): void => {
  const trimmed = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  checkSegments('prefix', prefix, trimmed.split('/'));
};
