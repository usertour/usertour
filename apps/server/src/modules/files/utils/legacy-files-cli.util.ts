import { parseStorageConfig } from '@/modules/common/config/config';
import type { Config } from '@/modules/common/types/config.type';
import { storageConfigProblems } from '@/modules/storage/utils/storage-config-problems.util';

import { normalizeLegacyBaseUrls } from '../services/legacy-files.service';
import type { LegacyFilesReport } from '../types/legacy-files-report.type';

/** How many keys of each kind the CLI report lists before truncating. */
const LOGGED_KEYS = 20;

export type LegacyBackfillCliArgs = {
  apply: boolean;
  domains: string[];
  help: boolean;
};

export type LegacyBackfillPlan = {
  storage: Config['storage'];
  baseUrls: string[];
  apply: boolean;
};

export const LEGACY_BACKFILL_USAGE = [
  'Usage:',
  '  pnpm --filter @usertour/server files:backfill-legacy -- [--dry-run | --apply] [--domain <url>]...',
  '  node /app/apps/server/dist/cli/backfill-legacy-files [--dry-run | --apply] [--domain <url>]...',
  '',
  'Options:',
  '  --dry-run         Scan project data and inspect S3 without writing File rows (default)',
  '  --apply           Register existing legacy S3 objects into the File table (idempotent)',
  '  --domain <url>    Additional historical public base URL to match (repeatable)',
  '  -h, --help        Show this help message',
].join('\n');

const isHttpUrl = (value: string): boolean => {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * Parses argv (without node/script path) for the manual legacy-file backfill
 * CLI. Defaults to dry-run; mutating the database always requires `--apply`.
 */
export const parseLegacyBackfillArgs = (argv: readonly string[]): LegacyBackfillCliArgs => {
  const tokens = argv[0] === '--' ? argv.slice(1) : argv;
  let sawDryRun = false;
  let sawApply = false;
  let help = false;
  const rawDomains: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const arg = tokens[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--dry-run') {
      sawDryRun = true;
    } else if (arg === '--apply') {
      sawApply = true;
    } else if (arg === '--domain') {
      const value = tokens[i + 1];
      if (!value || value.startsWith('-')) {
        throw new Error('--domain requires an http(s) URL value.');
      }
      rawDomains.push(value);
      i++;
    } else if (arg.startsWith('--domain=')) {
      const value = arg.slice('--domain='.length);
      if (!value) {
        throw new Error('--domain requires an http(s) URL value.');
      }
      rawDomains.push(value);
    } else {
      throw new Error(`Unknown argument "${arg}". Run with --help for usage.`);
    }
  }

  if (sawDryRun && sawApply) {
    throw new Error('Cannot combine --dry-run and --apply.');
  }

  for (const domain of rawDomains) {
    if (!isHttpUrl(domain)) {
      throw new Error(`--domain must be a full http(s) URL, got "${domain}".`);
    }
  }

  return {
    apply: sawApply,
    domains: normalizeLegacyBaseUrls(rawDomains),
    help,
  };
};

/**
 * Validates that S3 storage is configured and computes the full set of base
 * URLs (configured `STORAGE_PUBLIC_URL` / `AWS_S3_DOMAIN` plus any `--domain`
 * overrides) for the manual legacy-file backfill.
 */
export const resolveLegacyBackfillPlan = (
  env: NodeJS.ProcessEnv,
  args: Pick<LegacyBackfillCliArgs, 'apply' | 'domains'>,
): LegacyBackfillPlan => {
  const storage = parseStorageConfig(env);
  if (storage.type !== 's3') {
    throw new Error(
      `Legacy file backfill only applies to S3 storage (current storage type is "${storage.type}"). Configure STORAGE_S3_* / AWS_S3_* first.`,
    );
  }
  const problems = storageConfigProblems(storage);
  if (problems.length > 0) {
    throw new Error(`S3 storage is misconfigured: ${problems.join('; ')}.`);
  }
  const baseUrls = normalizeLegacyBaseUrls([...storage.legacyPublicUrls, ...args.domains]);
  if (baseUrls.length === 0) {
    throw new Error(
      'No base URLs configured to match legacy files. Set STORAGE_PUBLIC_URL (or AWS_S3_DOMAIN) or pass --domain <url>.',
    );
  }
  return {
    storage,
    baseUrls,
    apply: args.apply,
  };
};

/** Formats a human-readable CLI summary of a legacy-file backfill run. */
export const formatLegacyFilesReport = (
  report: LegacyFilesReport,
  { apply, baseUrls }: { apply: boolean; baseUrls: readonly string[] },
): string => {
  const listed = (keys: string[]) =>
    keys.length > LOGGED_KEYS
      ? `${keys.slice(0, LOGGED_KEYS).join(', ')}, … (${keys.length - LOGGED_KEYS} more)`
      : keys.join(', ');

  const mode = apply ? 'apply' : 'dry-run';
  const outcome = apply
    ? report.references > report.registered
      ? `Registered ${report.registered} new row(s) (${report.references - report.registered} already registered).`
      : `Registered ${report.registered} new row(s).`
    : 'Dry run — nothing written. Re-run with --apply to register rows.';

  const lines = [
    `Legacy files (${mode}): ${report.keys} file(s) used by ${report.projects} project(s), ${report.references} use(s), ${report.bytes} bytes; ${report.sharedKeys.length} used by several projects, ${report.missingKeys.length} missing, ${report.nonImageKeys.length} not an image type. ${outcome}`,
    `Matched base URLs: ${baseUrls.join(', ')}`,
  ];
  if (report.sharedKeys.length > 0) {
    lines.push(
      `Used by several projects: ${listed(report.sharedKeys.map(({ key, projects }) => `${key} (${projects})`))}`,
    );
  }
  if (report.missingKeys.length > 0) {
    lines.push(`Missing (skipped): ${listed(report.missingKeys)}`);
  }
  if (report.nonImageKeys.length > 0) {
    lines.push(`Not an image type: ${listed(report.nonImageKeys)}`);
  }
  return lines.join('\n');
};
