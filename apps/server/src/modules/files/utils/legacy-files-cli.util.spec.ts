import {
  formatLegacyFilesReport,
  parseLegacyBackfillArgs,
  resolveLegacyBackfillPlan,
} from './legacy-files-cli.util';

const S3_ENV: NodeJS.ProcessEnv = {
  STORAGE_S3_REGION: 'us-east-1',
  STORAGE_S3_BUCKET: 'assets',
  STORAGE_PUBLIC_URL: 'https://cdn.example.com/',
  AWS_S3_DOMAIN: 'https://old.example.com/',
};

describe('legacy-files-cli.util', () => {
  describe('parseLegacyBackfillArgs', () => {
    it('defaults to dry-run with no domains', () => {
      expect(parseLegacyBackfillArgs([])).toEqual({
        apply: false,
        domains: [],
        help: false,
      });
      expect(parseLegacyBackfillArgs(['--dry-run'])).toEqual({
        apply: false,
        domains: [],
        help: false,
      });
    });

    it('accepts --apply, repeatable --domain forms, and a leading -- separator', () => {
      expect(
        parseLegacyBackfillArgs([
          '--',
          '--apply',
          '--domain',
          'https://legacy-a.example.com/',
          '--domain=https://legacy-b.example.com///',
          '--domain',
          'https://legacy-a.example.com',
        ]),
      ).toEqual({
        apply: true,
        domains: ['https://legacy-a.example.com', 'https://legacy-b.example.com'],
        help: false,
      });
    });

    it('accepts --help and -h', () => {
      expect(parseLegacyBackfillArgs(['--help']).help).toBe(true);
      expect(parseLegacyBackfillArgs(['-h']).help).toBe(true);
    });

    it('rejects combining --dry-run and --apply', () => {
      expect(() => parseLegacyBackfillArgs(['--dry-run', '--apply'])).toThrow(
        /Cannot combine --dry-run and --apply/,
      );
    });

    it('rejects missing or non-http(s) --domain values and unknown arguments', () => {
      expect(() => parseLegacyBackfillArgs(['--domain'])).toThrow(/--domain requires/);
      expect(() => parseLegacyBackfillArgs(['--domain', '--apply'])).toThrow(/--domain requires/);
      expect(() => parseLegacyBackfillArgs(['--domain='])).toThrow(/--domain requires/);
      expect(() => parseLegacyBackfillArgs(['--domain', 's3://bucket'])).toThrow(
        /must be a full http\(s\) URL/,
      );
      expect(() => parseLegacyBackfillArgs(['--bogus'])).toThrow(/Unknown argument/);
    });
  });

  describe('resolveLegacyBackfillPlan', () => {
    it('rejects local storage', () => {
      expect(() => resolveLegacyBackfillPlan({}, { apply: false, domains: [] })).toThrow(
        /only applies to S3 storage/,
      );
      expect(() =>
        resolveLegacyBackfillPlan(
          { ...S3_ENV, STORAGE_TYPE: 'local' },
          { apply: false, domains: [] },
        ),
      ).toThrow(/only applies to S3 storage/);
    });

    it('rejects misconfigured S3 settings', () => {
      expect(() =>
        resolveLegacyBackfillPlan({ STORAGE_S3_BUCKET: 'assets' }, { apply: false, domains: [] }),
      ).toThrow(/S3 storage is misconfigured/);
    });

    it('merges STORAGE_PUBLIC_URL, AWS_S3_DOMAIN, and extra --domain URLs without duplicates', () => {
      const plan = resolveLegacyBackfillPlan(S3_ENV, {
        apply: true,
        domains: ['https://old.example.com', 'https://extra.example.com/'],
      });
      expect(plan.apply).toBe(true);
      expect(plan.storage.type).toBe('s3');
      expect(plan.baseUrls).toEqual([
        'https://cdn.example.com',
        'https://old.example.com',
        'https://extra.example.com',
      ]);
    });
  });

  describe('formatLegacyFilesReport', () => {
    it('renders dry-run and apply summaries with detail sections', () => {
      const report = {
        projects: 2,
        keys: 3,
        references: 4,
        bytes: 1024,
        sharedKeys: [{ key: '1111/shared.png', projects: 2 }],
        missingKeys: ['2222/gone.png'],
        nonImageKeys: ['3333/doc.pdf'],
        registered: 0,
      };
      const dryRun = formatLegacyFilesReport(report, {
        apply: false,
        baseUrls: ['https://cdn.example.com'],
      });
      expect(dryRun).toContain('Legacy files (dry-run): 3 file(s) used by 2 project(s)');
      expect(dryRun).toContain('Dry run — nothing written');
      expect(dryRun).toContain('Matched base URLs: https://cdn.example.com');
      expect(dryRun).toContain('Used by several projects: 1111/shared.png (2)');
      expect(dryRun).toContain('Missing (skipped): 2222/gone.png');
      expect(dryRun).toContain('Not an image type: 3333/doc.pdf');

      const applied = formatLegacyFilesReport(
        { ...report, registered: 1 },
        { apply: true, baseUrls: ['https://cdn.example.com'] },
      );
      expect(applied).toContain('Legacy files (apply):');
      expect(applied).toContain('Registered 1 new row(s) (3 already registered).');
    });
  });
});
