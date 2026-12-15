import { PrismaClient } from '@prisma/client';
import { config as loadEnv } from 'dotenv';

import { LegacyFilesService } from '@/modules/files/services/legacy-files.service';
import {
  formatLegacyFilesReport,
  LEGACY_BACKFILL_USAGE,
  parseLegacyBackfillArgs,
  resolveLegacyBackfillPlan,
} from '@/modules/files/utils/legacy-files-cli.util';
import { S3StorageDriver } from '@/modules/storage/drivers/s3.driver';

const loadDotEnv = (): void => {
  const preExisting = new Set(Object.keys(process.env));
  const { parsed } = loadEnv();
  if (!parsed) {
    return;
  }
  const expand = (key: string, seen = new Set<string>()): string => {
    const raw = process.env[key] ?? '';
    if (!raw.includes('${')) {
      return raw;
    }
    seen.add(key);
    const expanded = raw.replace(/\$\{([A-Za-z0-9_]+)\}/g, (match, ref: string) => {
      if (seen.has(ref)) {
        return match;
      }
      if (!preExisting.has(ref) && ref in parsed) {
        return expand(ref, new Set(seen));
      }
      return process.env[ref] ?? match;
    });
    process.env[key] = expanded;
    return expanded;
  };
  for (const key of Object.keys(parsed)) {
    if (!preExisting.has(key)) {
      expand(key);
    }
  }
};

async function main(): Promise<void> {
  loadDotEnv();

  const args = parseLegacyBackfillArgs(process.argv.slice(2));
  if (args.help) {
    console.log(LEGACY_BACKFILL_USAGE);
    return;
  }

  const plan = resolveLegacyBackfillPlan(process.env, args);
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL is not set.');
  }

  const prisma = new PrismaClient();
  const driver = new S3StorageDriver(plan.storage.s3);
  try {
    const service = new LegacyFilesService(prisma, driver);
    const report = await service.backfill({
      baseUrls: plan.baseUrls,
      apply: plan.apply,
    });
    console.log(
      formatLegacyFilesReport(report, {
        apply: plan.apply,
        baseUrls: plan.baseUrls,
      }),
    );
  } finally {
    driver.close();
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
