import { resolve } from 'node:path';

import { Logger } from '@nestjs/common';
import { isHttpUrl } from '@usertour/helpers';
import { z } from 'zod';

import type { Config } from '../types/config.type';

const DEFAULT_PROJECT_DELETION_GRACE_DAYS = 7;
const MAX_PROJECT_DELETION_GRACE_DAYS = 365;

// Public links require an explicit scheme separator and must never expose credentials.
const publicLinkSchema = z
  .string()
  .regex(/^https?:\/\//i)
  .refine(isHttpUrl)
  .transform((value) => new URL(value))
  .refine((url) => !url.username && !url.password);

const readLegalUrl = (name: 'TERMS_OF_SERVICE_URL' | 'PRIVACY_POLICY_URL'): string => {
  const value = process.env[name]?.trim();
  if (!value) return '';

  const result = publicLinkSchema.safeParse(value);
  if (result.success) return result.data.href;

  // Never log a rejected value.
  Logger.warn(`Ignoring ${name}. Expected an absolute HTTP(S) URL without credentials.`, 'Config');
  return '';
};

/**
 * PROJECT_DELETION_GRACE_DAYS as whole days in 1–365. Anything else falls
 * back to the default with a warning rather than failing the boot: at least
 * one day always stays to undo a mistaken delete.
 */
export const parseProjectDeletionGraceDays = (raw: string | undefined): number => {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_PROJECT_DELETION_GRACE_DAYS;
  }
  const days = Number(raw);
  if (Number.isInteger(days) && days >= 1 && days <= MAX_PROJECT_DELETION_GRACE_DAYS) {
    return days;
  }
  Logger.warn(
    `PROJECT_DELETION_GRACE_DAYS="${raw}" is not a whole number of days from 1 to ${MAX_PROJECT_DELETION_GRACE_DAYS}; using ${DEFAULT_PROJECT_DELETION_GRACE_DAYS}.`,
    'Config',
  );
  return DEFAULT_PROJECT_DELETION_GRACE_DAYS;
};

/** The first of `names` that is set to something other than blanks, trimmed; '' when none is. */
const firstSet = (env: NodeJS.ProcessEnv, ...names: string[]): string => {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) {
      return value;
    }
  }
  return '';
};

/**
 * File storage settings. Every STORAGE_S3_* name falls back to the AWS_S3_*
 * name it replaced, so existing deployments keep working unchanged.
 * AWS_S3_DOMAIN stands in for STORAGE_PUBLIC_URL only while the S3 driver is
 * active: a value left over from an old S3 setup must not redirect the URLs
 * of files on the local driver.
 */
export const parseStorageConfig = (env: NodeJS.ProcessEnv): Config['storage'] => {
  const s3 = {
    region: firstSet(env, 'STORAGE_S3_REGION', 'AWS_S3_REGION'),
    endpoint: firstSet(env, 'STORAGE_S3_ENDPOINT', 'AWS_S3_ENDPOINT'),
    accessKeyId: firstSet(env, 'STORAGE_S3_ACCESS_KEY_ID', 'AWS_S3_ACCESS_KEY_ID'),
    secretAccessKey: firstSet(env, 'STORAGE_S3_SECRET_ACCESS_KEY', 'AWS_S3_SECRET_ACCESS_KEY'),
    bucket: firstSet(env, 'STORAGE_S3_BUCKET', 'AWS_S3_BUCKET'),
    forcePathStyle: firstSet(env, 'STORAGE_S3_FORCE_PATH_STYLE') === 'true',
    presignedUrlBase: firstSet(env, 'STORAGE_S3_PRESIGNED_URL_BASE'),
  };

  const requestedType = firstSet(env, 'STORAGE_TYPE').toLowerCase();
  const typeForced = requestedType === 's3' || requestedType === 'local';
  if (requestedType && !typeForced) {
    Logger.warn(
      `STORAGE_TYPE="${env.STORAGE_TYPE}" is not "s3" or "local"; choosing the driver from the other storage settings.`,
      'Config',
    );
  }
  // A region alone doesn't select S3: it is often set for other AWS clients.
  const s3Configured = Boolean(s3.bucket || s3.endpoint || s3.accessKeyId || s3.secretAccessKey);
  const type = typeForced
    ? (requestedType as 's3' | 'local')
    : s3Configured
      ? ('s3' as const)
      : ('local' as const);

  const publicUrl =
    firstSet(env, 'STORAGE_PUBLIC_URL') || (type === 's3' ? firstSet(env, 'AWS_S3_DOMAIN') : '');

  const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, '');
  // Those URLs were `${AWS_S3_DOMAIN}/${key}`; STORAGE_PUBLIC_URL may point
  // somewhere else since. Only the S3 driver ever stored them.
  const legacyPublicUrls =
    type === 's3'
      ? [...new Set([publicUrl, firstSet(env, 'AWS_S3_DOMAIN')].map(withoutTrailingSlash))].filter(
          Boolean,
        )
      : [];

  return {
    type,
    typeForced,
    publicUrl: withoutTrailingSlash(publicUrl),
    legacyPublicUrls,
    localPath: resolve(firstSet(env, 'STORAGE_LOCAL_PATH') || '.local-storage'),
    s3,
  };
};

/**
 * Build the application config inside Nest's `ConfigModule` load factory rather
 * than at module import time: `tracer.ts` runs `dotenv.config()` before
 * `AppModule` loads, leaving `${VAR}` references unexpanded in `process.env`
 * until `ConfigModule.forRoot({ expandVariables: true })` runs `dotenv-expand`.
 */
export default (): Config => ({
  nest: {
    port: process.env.NEST_SERVER_PORT ? Number.parseInt(process.env.NEST_SERVER_PORT) : 3000,
  },
  cors: {
    enabled: true,
  },
  swagger: {
    enabled: true,
    title: 'Nestjs FTW',
    description: 'The nestjs API description',
    version: '1.5',
    path: 'api',
  },
  graphql: {
    playgroundEnabled: true,
    debug: true,
    schemaDestination: './src/schema.graphql',
    sortSchema: true,
  },
  database: {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT ? Number.parseInt(process.env.DB_PORT) : 5432,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB,
    schema: process.env.DB_SCHEMA,
    url: process.env.DATABASE_URL,
  },
  email: {
    host: process.env.EMAIL_HOST,
    port: process.env.EMAIL_PORT ? Number.parseInt(process.env.EMAIL_PORT) : 465,
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
  redis: {
    host: process.env.Redis_HOST,
    port: process.env.Redis_PORT ? Number.parseInt(process.env.Redis_PORT) : 6379,
    username: process.env.Redis_USER,
    password: process.env.Redis_PASS,
    tls: process.env.Redis_TLS === 'true',
    // Logical database index. The e2e suite runs on its own index so its
    // queues, locks and cursors never mix with a dev server on the same Redis.
    db: process.env.Redis_DB ? Number.parseInt(process.env.Redis_DB) : 0,
  },
  app: {
    homepageUrl: process.env.APP_HOMEPAGE_URL || '',
    termsOfServiceUrl: readLegalUrl('TERMS_OF_SERVICE_URL'),
    privacyPolicyUrl: readLegalUrl('PRIVACY_POLICY_URL'),
    apiUrl: process.env.API_URL || '',
    // Full public MCP endpoint (e.g. https://api.usertour.io/mcp). Defaults to
    // `${API_URL}/mcp` when unset — and note this CONFIG value may end up ''
    // (both envs unset): the actual source of truth every consumer reads is
    // resolveMcpResource (resolve-origin.ts), which falls back to deriving
    // from the request. Do NOT add another fallback at a consumer — the three
    // consumers (Settings -> MCP display, the OAuth protected-resource
    // metadata `resource` validated per RFC 9728, and the /mcp 401 challenge)
    // must keep byte-identical values or clients refuse the mismatch. Serving
    // MCP on its own domain is just setting this (that domain must proxy
    // /oauth/* and /.well-known/oauth-* too).
    mcpServerUrl:
      process.env.MCP_SERVER_URL ||
      (process.env.API_URL ? `${process.env.API_URL.replace(/\/+$/, '')}/mcp` : ''),
    docUrl: process.env.DOC_URL || '',
    // The SSO OIDC redirect URI, defined once: override with SSO_CALLBACK_URL,
    // otherwise derived from API_URL (fixed path). Both the openid-client
    // redirect_uri and the value shown to admins (via globalConfig) read this,
    // so the two can't drift.
    ssoCallbackUrl:
      process.env.SSO_CALLBACK_URL || `${process.env.API_URL || ''}/api/auth/sso/callback`,
  },
  storage: parseStorageConfig(process.env),
  stripe: {
    apiKey: process.env.STRIPE_API_KEY || 'test',
    webhookSecret: {
      account: process.env.STRIPE_ACCOUNT_WEBHOOK_SECRET || 'test',
      accountTest: process.env.STRIPE_ACCOUNT_TEST_WEBHOOK_SECRET || 'test',
    },
    sessionSuccessUrl: process.env.STRIPE_SESSION_SUCCESS_URL || '',
    sessionCancelUrl: process.env.STRIPE_SESSION_CANCEL_URL || '',
    portalReturnUrl: process.env.STRIPE_PORTAL_RETURN_URL || '',
  },

  auth: {
    mockatoo: {
      enabled: process.env.MOCKATOO_ENABLED === 'true' && process.env.NODE_ENV !== 'production',
      origin: process.env.MOCKATOO_URL || 'https://app.mockatoo.globalunderdog.com',
    },
    cookie: {
      secure: process.env.USERTOUR_COOKIE_SECURE === 'true',
      domain: process.env.USERTOUR_COOKIE_DOMAIN,
    },
    email: {
      enabled: process.env.EMAIL_AUTH_ENABLED === 'true',
      sender: process.env.EMAIL_SENDER || 'Usertour <support@usertour.io>',
      resendApiKey: process.env.RESEND_API_KEY || 'test',
    },
    jwt: {
      secret: process.env.JWT_SECRET || 'test',
      // Signs and verifies refresh tokens. Defaults to the session secret, so
      // an instance that sets nothing behaves as before; set JWT_REFRESH_SECRET
      // to keep the two token kinds apart at the key level as well as by claim.
      refreshSecret: process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || 'test',
      expiresIn: process.env.JWT_EXPIRATION_TIME || '1h',
      refreshExpiresIn: process.env.JWT_REFRESH_EXPIRATION_TIME || '7d',
    },
    github: {
      enabled: process.env.GITHUB_AUTH_ENABLED === 'true',
      clientId: process.env.GITHUB_CLIENT_ID || 'test',
      clientSecret: process.env.GITHUB_CLIENT_SECRET || 'test',
      callbackUrl:
        process.env.GITHUB_CALLBACK_URL || `${process.env.API_URL || ''}/api/auth/github/callback`,
    },
    google: {
      enabled: process.env.GOOGLE_AUTH_ENABLED === 'true',
      clientId: process.env.GOOGLE_CLIENT_ID || 'test',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'test',
      callbackUrl:
        process.env.GOOGLE_CALLBACK_URL || `${process.env.API_URL || ''}/api/auth/google/callback`,
    },
  },
  content: {
    limit: {
      survey: process.env.SURVEY_CONTENT_LIMIT
        ? Number.parseInt(process.env.SURVEY_CONTENT_LIMIT)
        : -1,
    },
  },
  projects: {
    // On unless set to 'false'. Turning it off refuses new deletions only:
    // projects deleted before keep their schedule and are still purged.
    deletionEnabled: process.env.PROJECT_DELETION_ENABLED !== 'false',
    // Read when a project is deleted and stamped into its purgeAfter, so a
    // change only applies to deletions made after it.
    deletionGraceDays: parseProjectDeletionGraceDays(process.env.PROJECT_DELETION_GRACE_DAYS),
  },
  ai: {
    // 'anthropic' (default), 'openai-compatible' (any OpenAI-shaped gateway)
    // or 'bedrock' (AWS). The feature is enabled by setting the API key —
    // except for bedrock, where selecting the provider is the signal: it can
    // authenticate keylessly through the AWS default credential chain.
    provider: process.env.AI_PROVIDER || 'anthropic',
    apiKey: process.env.AI_API_KEY || '',
    model: process.env.AI_MODEL || 'claude-opus-4-8',
    baseUrl: process.env.AI_BASE_URL || '',
    // bedrock only. Region falls back to AWS_REGION; credentials fall back
    // to the AWS default chain (env vars, profile, instance role).
    awsRegion: process.env.AI_AWS_REGION || '',
    awsAccessKeyId: process.env.AI_AWS_ACCESS_KEY_ID || '',
    awsSecretAccessKey: process.env.AI_AWS_SECRET_ACCESS_KEY || '',
  },
  // CRM providers (ADR 0013). Usertour Cloud ships its own HubSpot app; a
  // self-hosted instance registers its own and supplies the pair here. The
  // callback must match a redirect URL registered on the app.
  hubspot: {
    clientId: process.env.HUBSPOT_CLIENT_ID || '',
    clientSecret: process.env.HUBSPOT_CLIENT_SECRET || '',
    callbackUrl:
      process.env.HUBSPOT_CALLBACK_URL ||
      `${(process.env.API_URL || '').replace(/\/+$/, '')}/api/integrations/hubspot/oauth/callback`,
  },
  globalConfig: {
    isSelfHostedMode: process.env.IS_SELF_HOSTED_MODE !== 'false',
    // Whether the server may make outbound requests to private / internal
    // addresses. Secure by default (false → public targets only), independent
    // of the deployment mode. A deployment whose IdP / webhook target lives on
    // an internal network must opt in explicitly with
    // ALLOW_PRIVATE_NETWORK_EGRESS=true.
    allowPrivateNetworkEgress: process.env.ALLOW_PRIVATE_NETWORK_EGRESS === 'true',
  },
  encryption: {
    // 64-hex-char (32-byte) AES-256 key. Override `ENCRYPTION_KEY` in
    // production — the all-zero default is a sentinel for local dev
    // and is intentionally weak so accidentally shipping it is
    // obvious in a leaked DB dump.
    key: process.env.ENCRYPTION_KEY || '0'.repeat(64),
  },
});
