import {
  isLegacyBackfillComplete,
  type LegacyBackfillScopeConfig,
  mergeLegacyBackfillScope,
} from './legacy-backfill-scope.util';

const s3Config = (
  urls: string[],
  overrides: Partial<LegacyBackfillScopeConfig['s3']> = {},
): LegacyBackfillScopeConfig => ({
  type: 's3',
  legacyPublicUrls: urls,
  s3: {
    region: 'us-east-1',
    endpoint: '',
    accessKeyId: 'k',
    secretAccessKey: 's',
    bucket: 'assets',
    forcePathStyle: false,
    presignedUrlBase: '',
    ...overrides,
  },
});

const localConfig: LegacyBackfillScopeConfig = {
  type: 'local',
  legacyPublicUrls: [],
  s3: {
    region: '',
    endpoint: '',
    accessKeyId: '',
    secretAccessKey: '',
    bucket: '',
    forcePathStyle: false,
    presignedUrlBase: '',
  },
};

describe('legacy-backfill-scope', () => {
  const at = new Date('2026-11-01T00:00:00Z');

  it('treats local storage as always complete without requiring a DB flag', () => {
    expect(isLegacyBackfillComplete(localConfig, null)).toBe(true);
    expect(
      isLegacyBackfillComplete(localConfig, {
        legacyFilesBackfilledAt: null,
        legacyFilesBackfilledScope: null,
      }),
    ).toBe(true);
  });

  it('treats S3 with missing bucket or public URLs as incomplete', () => {
    const scope = mergeLegacyBackfillScope(null, s3Config(['https://cdn.example.com']));
    expect(
      isLegacyBackfillComplete(s3Config([]), {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: scope,
      }),
    ).toBe(false);
    expect(
      isLegacyBackfillComplete(s3Config(['https://cdn.example.com'], { bucket: '' }), {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: scope,
      }),
    ).toBe(false);
  });

  it('requires a matching scope and invalidates when a legacy domain or bucket is added/changed', () => {
    const newOnly = s3Config(['https://new.example.com']);
    const withOld = s3Config(['https://new.example.com', 'https://old.example.com']);
    const otherBucket = s3Config(['https://new.example.com'], { bucket: 'other' });
    const otherEndpoint = s3Config(['https://new.example.com'], {
      endpoint: 'https://r2.example.com',
    });

    // Legacy row with timestamp only (no scope) must re-run once.
    expect(
      isLegacyBackfillComplete(newOnly, {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: null,
      }),
    ).toBe(false);

    const scopeNewOnly = mergeLegacyBackfillScope(null, newOnly);
    expect(
      isLegacyBackfillComplete(newOnly, {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: scopeNewOnly,
      }),
    ).toBe(true);
    // Adding the old domain invalidates completion so backfill re-runs.
    expect(
      isLegacyBackfillComplete(withOld, {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: scopeNewOnly,
      }),
    ).toBe(false);
    // Changing bucket or endpoint invalidates completion.
    expect(
      isLegacyBackfillComplete(otherBucket, {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: scopeNewOnly,
      }),
    ).toBe(false);
    expect(
      isLegacyBackfillComplete(otherEndpoint, {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: scopeNewOnly,
      }),
    ).toBe(false);
  });

  it('merges URLs for the same bucket and keeps completion when an old domain is later removed', () => {
    const scope1 = mergeLegacyBackfillScope(null, s3Config(['https://new.example.com']));
    const scope2 = mergeLegacyBackfillScope(
      scope1,
      s3Config(['https://new.example.com', 'https://old.example.com']),
    );
    expect(JSON.parse(scope2!)).toEqual({
      endpoint: '',
      bucket: 'assets',
      urls: ['https://new.example.com', 'https://old.example.com'],
    });
    // Later dropping old.example.com still stays complete.
    expect(
      isLegacyBackfillComplete(s3Config(['https://new.example.com']), {
        legacyFilesBackfilledAt: at,
        legacyFilesBackfilledScope: scope2,
      }),
    ).toBe(true);
  });

  it('replaces the scope when switching to a different bucket', () => {
    const scopeA = mergeLegacyBackfillScope(
      null,
      s3Config(['https://old.example.com'], { bucket: 'bucket-a' }),
    );
    const scopeB = mergeLegacyBackfillScope(
      scopeA,
      s3Config(['https://new.example.com'], { bucket: 'bucket-b' }),
    );
    expect(JSON.parse(scopeB!)).toEqual({
      endpoint: '',
      bucket: 'bucket-b',
      urls: ['https://new.example.com'],
    });
  });
});
