import { TEMPLATE_IMAGE_URLS } from '@usertour/constants';

import { assertStorageKey } from '@/modules/storage/utils/storage-key.util';

/**
 * `{uuid}/{file name}`: the only key layout uploads had before files were
 * tracked. Anything else under the public URL (managed files, objects put
 * there by hand) is never treated as a legacy upload.
 */
const LEGACY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/]+$/i;
/** Where an unquoted URL inside longer text (CSS, HTML) ends. */
const URL_END = /[\s"'`()<>]/;
/** Matching quote delimiters that may wrap a URL in CSS, HTML, or serialized strings. */
const URL_QUOTES = ['\\"', "\\'", '"', "'", '`', '&quot;', '&#39;'] as const;

/** Keys of the template images, which belong to Usertour, not to a project. */
export const TEMPLATE_IMAGE_KEYS: ReadonlySet<string> = new Set(
  Object.values(TEMPLATE_IMAGE_URLS).map((url) =>
    decodeURIComponent(new URL(url).pathname.slice(1)),
  ),
);

const isLegacyKey = (key: string): boolean => {
  if (!LEGACY_KEY.test(key)) {
    return false;
  }
  try {
    assertStorageKey(key);
    return true;
  } catch {
    return false;
  }
};

/** The URL as written, without a query or fragment, and percent-decoded. */
const keyVariants = (raw: string): string[] => {
  const variants = new Set([raw, raw.split(/[?#]/)[0]]);
  for (const variant of [...variants]) {
    try {
      variants.add(decodeURIComponent(variant));
    } catch {
      // Not valid percent-encoding: the raw form is all there is.
    }
  }
  return [...variants];
};

const collectFromText = (
  text: string,
  baseUrl: string,
  ignoredKeys: ReadonlySet<string>,
  keys: Set<string>,
) => {
  const prefix = `${baseUrl}/`;
  for (let at = text.indexOf(prefix); at !== -1; at = text.indexOf(prefix, at + 1)) {
    // Old uploads joined `${AWS_S3_DOMAIN}/${key}` verbatim, so a domain with
    // a trailing slash left extra `/` before the key.
    const rest = text.slice(at + prefix.length).replace(/^\/+/, '');
    const candidates = [rest.split(URL_END)[0]];
    // A string that is just the URL: the file name may contain spaces.
    if (text.slice(0, at).trim() === '') {
      candidates.push(rest.trim());
    }
    // A quoted URL inside CSS or HTML (e.g. url("...") / src='...'): extract
    // up to the matching quote so spaces and parentheses in the file name survive.
    for (const quote of URL_QUOTES) {
      if (text.endsWith(quote, at)) {
        const end = rest.indexOf(quote);
        if (end !== -1) {
          candidates.push(rest.slice(0, end).trim());
        }
        break;
      }
    }
    for (const candidate of candidates) {
      for (const key of keyVariants(candidate)) {
        if (isLegacyKey(key) && !ignoredKeys.has(key)) {
          keys.add(key);
        }
      }
    }
  }
};

/**
 * Adds to `keys` the storage key of every legacy upload URL (one under a base
 * in `baseUrls`) found in the strings of `value`, at any depth. Old uploads
 * put the file name in the URL unencoded, so one URL may yield a few
 * candidate keys; the caller keeps those whose object exists.
 */
export const collectLegacyFileKeys = (
  value: unknown,
  baseUrls: readonly string[],
  keys: Set<string>,
  ignoredKeys: ReadonlySet<string> = TEMPLATE_IMAGE_KEYS,
): void => {
  if (typeof value === 'string') {
    for (const baseUrl of baseUrls) {
      collectFromText(value, baseUrl, ignoredKeys, keys);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectLegacyFileKeys(item, baseUrls, keys, ignoredKeys);
    }
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) {
      collectLegacyFileKeys(item, baseUrls, keys, ignoredKeys);
    }
  }
};
