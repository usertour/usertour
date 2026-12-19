/** Upper bounds for one S3 request, so a stalled backend can't hang an upload or a purge. */
export const S3_CONNECTION_TIMEOUT_MS = 5_000;
export const S3_REQUEST_TIMEOUT_MS = 60_000;
export const S3_MAX_SOCKETS = 50;
/** Requests slower than this are logged, to spot a struggling backend. */
export const S3_SLOW_REQUEST_MS = 2_000;
