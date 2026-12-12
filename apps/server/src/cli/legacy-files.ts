import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import config from '@/modules/common/config/config';
import {
  applyReviewed,
  inventory,
  InventoryReviewError,
} from '@/modules/file/legacy/legacy-inventory';
import { S3Driver } from '@/modules/file-storage/drivers/s3.driver';
import { FileStorageService } from '@/modules/file-storage/services/file-storage.service';

async function main() {
  const {
    values: { report, apply },
  } = parseArgs({ options: { report: { type: 'string' }, apply: { type: 'string' } } });
  if (!!report === !!apply || !process.env.DATABASE_URL || !process.env.AWS_S3_DOMAIN) {
    console.error(
      'Set DATABASE_URL and AWS_S3_* and specify either --report <new.json> or --apply <reviewed.json>.',
    );
    process.exitCode = 1;
    return;
  }

  // No AppModule, background jobs, upload endpoints or storage writes.
  const settings = new ConfigService(config());
  const driver = new S3Driver(settings);
  const storage = new FileStorageService(driver, settings);
  const db = new PrismaClient();
  try {
    if (report) {
      const result = await inventory(db, storage);
      await writeFile(report, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      console.log('Read-only inventory completed.', result.counts);
    } else {
      const reviewed = JSON.parse(await readFile(apply, 'utf8'));
      const created = await applyReviewed(db, storage, reviewed);
      console.log('Reviewed file rows inserted.', created);
    }
  } finally {
    driver.onModuleDestroy();
    await db.$disconnect();
  }
}

main().catch((error) => {
  if (error instanceof InventoryReviewError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  // Prisma and storage errors can contain filenames or connection details.
  console.error(
    'Legacy file operation failed.',
    error?.code ?? error?.name,
    'Check configuration, report permissions and approvals against a new inventory.',
  );
  process.exitCode = 1;
});
