import type { JobsOptions } from 'bullmq';

export const QUEUE_SEND_MAGIC_LINK_EMAIL = 'sendMagicLinkEmail';
export const QUEUE_SEND_RESET_PASSWORD_EMAIL = 'sendResetPasswordEmail';
export const QUEUE_CLEAN_EXPIRED_REFRESH_TOKENS = 'cleanExpiredRefreshTokens';

const emailRetry = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
};

export const MAGIC_LINK_JOB_OPTIONS: JobsOptions = {
  ...emailRetry,
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 86400, count: 1000 },
};

// The reset job's sessionId is a bearer credential. Never retain terminal jobs.
export const RESET_PASSWORD_JOB_OPTIONS: JobsOptions = {
  ...emailRetry,
  removeOnComplete: true,
  removeOnFail: true,
};
