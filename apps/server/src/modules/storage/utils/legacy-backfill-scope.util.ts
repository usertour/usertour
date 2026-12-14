import type { Config } from '@/modules/common/types/config.type';

export type LegacyBackfillScopeConfig = Pick<Config['storage'], 'type' | 'legacyPublicUrls' | 's3'>;

export type LegacyBackfillRecord = {
  legacyFilesBackfilledAt?: Date | null;
  legacyFilesBackfilledScope?: string | null;
};

type ParsedScope = {
  endpoint: string;
  bucket: string;
  urls: string[];
};

const normalizeScope = (storage: LegacyBackfillScopeConfig): ParsedScope | null => {
  if (storage.type !== 's3') {
    return null;
  }
  const bucket = storage.s3.bucket.trim();
  const urls = [...new Set(storage.legacyPublicUrls.filter(Boolean))].sort();
  if (!bucket || urls.length === 0) {
    return null;
  }
  return {
    endpoint: storage.s3.endpoint.trim().replace(/\/+$/, ''),
    bucket,
    urls,
  };
};

const parseScope = (raw: string | null | undefined): ParsedScope | null => {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ParsedScope>;
    if (
      typeof parsed.endpoint !== 'string' ||
      typeof parsed.bucket !== 'string' ||
      !Array.isArray(parsed.urls) ||
      parsed.urls.some((url) => typeof url !== 'string')
    ) {
      return null;
    }
    return {
      endpoint: parsed.endpoint,
      bucket: parsed.bucket,
      urls: parsed.urls,
    };
  } catch {
    return null;
  }
};

/**
 * Whether the legacy-file backfill has already covered the current storage
 * configuration.
 *
 * - Non-S3 (local): always complete; local storage never held legacy S3 keys.
 * - S3 with missing bucket or public URLs: never complete (purges wait until
 *   configuration is fixed and the backfill runs).
 * - S3 with valid scope: complete only when `legacyFilesBackfilledAt` is set
 *   and `legacyFilesBackfilledScope` covers the same `(endpoint, bucket)` and
 *   every URL currently in `storage.legacyPublicUrls`.
 */
export const isLegacyBackfillComplete = (
  storage: LegacyBackfillScopeConfig,
  record: LegacyBackfillRecord | null | undefined,
): boolean => {
  if (storage.type !== 's3') {
    return true;
  }
  const current = normalizeScope(storage);
  if (!current || !record?.legacyFilesBackfilledAt) {
    return false;
  }
  const recorded = parseScope(record.legacyFilesBackfilledScope);
  if (!recorded || recorded.endpoint !== current.endpoint || recorded.bucket !== current.bucket) {
    return false;
  }
  const covered = new Set(recorded.urls);
  return current.urls.every((url) => covered.has(url));
};

/**
 * Serializes the completed backfill scope to store on `InstanceSetting`.
 * For the same `(endpoint, bucket)`, merges newly scanned URLs with previously
 * scanned ones so dropping an old fallback domain later doesn't trigger an
 * unnecessary re-backfill.
 */
export const mergeLegacyBackfillScope = (
  previousRaw: string | null | undefined,
  storage: LegacyBackfillScopeConfig,
): string | null => {
  const current = normalizeScope(storage);
  if (!current) {
    return null;
  }
  const previous = parseScope(previousRaw);
  const urls =
    previous && previous.endpoint === current.endpoint && previous.bucket === current.bucket
      ? [...new Set([...previous.urls, ...current.urls])].sort()
      : current.urls;
  return JSON.stringify({
    endpoint: current.endpoint,
    bucket: current.bucket,
    urls,
  });
};
