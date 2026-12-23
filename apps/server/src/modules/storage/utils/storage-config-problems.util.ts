import type { Config } from '@/modules/common/types/config.type';

const isHttpUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * What is wrong with the storage settings, as messages naming the variables
 * to fix; empty when the selected driver can start. Checks shape only — a
 * reachable bucket or a writable directory is proven when the driver starts.
 */
export const storageConfigProblems = (storage: Config['storage']): string[] => {
  const problems: string[] = [];
  if (storage.publicUrl && !isHttpUrl(storage.publicUrl)) {
    problems.push(
      `STORAGE_PUBLIC_URL (or AWS_S3_DOMAIN) must be a full http(s) URL, got "${storage.publicUrl}"`,
    );
  }
  if (storage.type === 'local') {
    return problems;
  }

  const { s3 } = storage;
  if (!s3.bucket) {
    problems.push('STORAGE_S3_BUCKET is not set');
  }
  if (!s3.region) {
    problems.push('STORAGE_S3_REGION is not set');
  }
  if (!storage.publicUrl) {
    problems.push(
      'STORAGE_PUBLIC_URL is not set (the public base URL uploaded files are served from, e.g. a CDN)',
    );
  }
  if (Boolean(s3.accessKeyId) !== Boolean(s3.secretAccessKey)) {
    problems.push(
      'STORAGE_S3_ACCESS_KEY_ID and STORAGE_S3_SECRET_ACCESS_KEY must be set together (or both left unset to use the default AWS credential chain)',
    );
  }
  if (s3.endpoint && !isHttpUrl(s3.endpoint)) {
    problems.push(`STORAGE_S3_ENDPOINT must be a full http(s) URL, got "${s3.endpoint}"`);
  }
  if (s3.presignedUrlBase && !isHttpUrl(s3.presignedUrlBase)) {
    problems.push(
      `STORAGE_S3_PRESIGNED_URL_BASE must be a full http(s) URL, got "${s3.presignedUrlBase}"`,
    );
  }
  return problems;
};
