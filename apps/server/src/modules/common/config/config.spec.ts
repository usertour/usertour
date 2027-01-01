import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { config as loadDotEnv } from 'dotenv';

import type { Config } from '../types/config.type';
import config, { parseProjectDeletionGraceDays, parseStorageConfig } from './config';

describe('authentication page links', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {});
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('leaves missing or blank links empty', () => {
    process.env.PRIVACY_POLICY_URL = '  ';
    expect(config().app).toMatchObject({ termsOfServiceUrl: '', privacyPolicyUrl: '' });
    expect(Logger.warn).not.toHaveBeenCalled();
  });

  it('accepts absolute HTTP(S) links and preserves their query and fragment', () => {
    process.env.TERMS_OF_SERVICE_URL = ' https://example.org/terms?v=2#scope ';
    process.env.PRIVACY_POLICY_URL = 'http://intranet:8080/privacy';
    expect(config().app).toMatchObject({
      termsOfServiceUrl: 'https://example.org/terms?v=2#scope',
      privacyPolicyUrl: 'http://intranet:8080/privacy',
    });
  });

  it('normalizes the protocol, hostname and default port', () => {
    process.env.TERMS_OF_SERVICE_URL = 'HTTPS://EXAMPLE.ORG:443';
    expect(config().app.termsOfServiceUrl).toBe('https://example.org/');
  });

  it.each([
    '/terms',
    'https://',
    'https:example.org/terms',
    'https:/example.org/terms',
    'javascript:alert(1)',
    'https://user@example.org/terms',
    'https://:password@example.org/terms',
    'https://user:pass@example.org/terms',
  ])('omits an invalid URL without affecting the other link or logging its value (%s)', (value) => {
    process.env.TERMS_OF_SERVICE_URL = value;
    process.env.PRIVACY_POLICY_URL = 'https://example.org/privacy';
    expect(config().app).toMatchObject({
      termsOfServiceUrl: '',
      privacyPolicyUrl: 'https://example.org/privacy',
    });
    expect(Logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('TERMS_OF_SERVICE_URL'),
      'Config',
    );
    expect(Logger.warn).not.toHaveBeenCalledWith(expect.stringContaining(value), 'Config');
  });
});

describe('parseProjectDeletionGraceDays', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('defaults to 7 days when unset', () => {
    expect(parseProjectDeletionGraceDays(undefined)).toBe(7);
    expect(parseProjectDeletionGraceDays(' ')).toBe(7);
    expect(warn).not.toHaveBeenCalled();
  });

  it('takes whole days from 1 to 365', () => {
    expect(parseProjectDeletionGraceDays('1')).toBe(1);
    expect(parseProjectDeletionGraceDays(' 30 ')).toBe(30);
    expect(parseProjectDeletionGraceDays('365')).toBe(365);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['0', '-3', '1.5', '366', 'seven'])(
    'falls back to 7 days with a warning for %p',
    (raw) => {
      expect(parseProjectDeletionGraceDays(raw)).toBe(7);
      expect(warn).toHaveBeenCalledTimes(1);
    },
  );
});

describe('parseStorageConfig', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('uses the local driver at ./.local-storage when nothing is set', () => {
    expect(parseStorageConfig({})).toEqual(
      expect.objectContaining({
        type: 'local',
        typeForced: false,
        publicUrl: '',
        legacyPublicUrls: [],
        localPath: resolve('.local-storage'),
      }),
    );
  });

  it('selects S3 from the old AWS_S3_* names alone, AWS_S3_DOMAIN included', () => {
    const storage = parseStorageConfig({
      AWS_S3_REGION: 'us-east-1',
      AWS_S3_ENDPOINT: 'https://s3.example.com',
      AWS_S3_ACCESS_KEY_ID: 'old-key',
      AWS_S3_SECRET_ACCESS_KEY: 'old-secret',
      AWS_S3_BUCKET: 'old-bucket',
      AWS_S3_DOMAIN: 'https://assets.example.com/',
    });
    expect(storage.type).toBe('s3');
    expect(storage.publicUrl).toBe('https://assets.example.com');
    expect(storage.s3).toEqual({
      region: 'us-east-1',
      endpoint: 'https://s3.example.com',
      accessKeyId: 'old-key',
      secretAccessKey: 'old-secret',
      bucket: 'old-bucket',
      forcePathStyle: false,
      presignedUrlBase: '',
    });
  });

  it('prefers each new name over the old one it replaced', () => {
    const storage = parseStorageConfig({
      STORAGE_S3_BUCKET: 'new-bucket',
      AWS_S3_BUCKET: 'old-bucket',
      STORAGE_S3_REGION: 'eu-west-1',
      AWS_S3_REGION: 'us-east-1',
      STORAGE_PUBLIC_URL: 'https://cdn.example.com',
      AWS_S3_DOMAIN: 'https://assets.example.com',
      STORAGE_S3_FORCE_PATH_STYLE: 'true',
      STORAGE_S3_PRESIGNED_URL_BASE: 'https://minio.example.com',
    });
    expect(storage.s3.bucket).toBe('new-bucket');
    expect(storage.s3.region).toBe('eu-west-1');
    expect(storage.publicUrl).toBe('https://cdn.example.com');
    expect(storage.s3.forcePathStyle).toBe(true);
    expect(storage.s3.presignedUrlBase).toBe('https://minio.example.com');
  });

  it('treats blank values as unset, so an empty new name falls back to the old one', () => {
    const storage = parseStorageConfig({ STORAGE_S3_BUCKET: '  ', AWS_S3_BUCKET: 'old-bucket' });
    expect(storage.s3.bucket).toBe('old-bucket');
  });

  it('ignores AWS_S3_DOMAIN while the local driver is active', () => {
    expect(parseStorageConfig({ AWS_S3_DOMAIN: 'https://assets.example.com' }).publicUrl).toBe('');
    expect(
      parseStorageConfig({
        STORAGE_TYPE: 'local',
        AWS_S3_BUCKET: 'old-bucket',
        AWS_S3_DOMAIN: 'https://assets.example.com',
      }),
    ).toEqual(expect.objectContaining({ type: 'local', typeForced: true, publicUrl: '' }));
  });

  it('finds legacy uploads under both the public URL and the old AWS_S3_DOMAIN on S3', () => {
    expect(
      parseStorageConfig({
        AWS_S3_BUCKET: 'bucket',
        STORAGE_PUBLIC_URL: 'https://cdn.example.com/',
        AWS_S3_DOMAIN: 'https://assets.example.com/',
      }).legacyPublicUrls,
    ).toEqual(['https://cdn.example.com', 'https://assets.example.com']);
    expect(
      parseStorageConfig({ AWS_S3_BUCKET: 'bucket', AWS_S3_DOMAIN: 'https://assets.example.com' })
        .legacyPublicUrls,
    ).toEqual(['https://assets.example.com']);
    expect(
      parseStorageConfig({
        STORAGE_PUBLIC_URL: 'https://files.example.com',
        AWS_S3_DOMAIN: 'https://assets.example.com',
      }).legacyPublicUrls,
    ).toEqual([]);
  });

  it('does not select S3 from a region alone', () => {
    expect(parseStorageConfig({ AWS_S3_REGION: 'us-east-1' }).type).toBe('local');
  });

  it('honours STORAGE_TYPE case-insensitively and marks the driver as forced', () => {
    expect(parseStorageConfig({ STORAGE_TYPE: 'S3' })).toEqual(
      expect.objectContaining({ type: 's3', typeForced: true }),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns about an unknown STORAGE_TYPE and chooses from the other settings', () => {
    const storage = parseStorageConfig({ STORAGE_TYPE: 'minio', STORAGE_S3_BUCKET: 'bucket' });
    expect(storage).toEqual(expect.objectContaining({ type: 's3', typeForced: false }));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('resolves STORAGE_LOCAL_PATH to an absolute path', () => {
    expect(parseStorageConfig({ STORAGE_LOCAL_PATH: '/var/lib/usertour' }).localPath).toBe(
      '/var/lib/usertour',
    );
  });
});

describe('default config factory with Nest ConfigModule variable expansion', () => {
  it('reads expanded .env variables even when dotenv.config ran earlier (tracer.ts boot order)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'usertour-config-expand-'));
    const envPath = join(tempDir, '.env');
    writeFileSync(
      envPath,
      [
        'TEST_STORAGE_CDN_URL=https://assets.example.com',
        'AWS_S3_BUCKET=expanded-bucket',
        'AWS_S3_DOMAIN=${TEST_STORAGE_CDN_URL}',
      ].join('\n'),
    );

    const trackedKeys = [
      'TEST_STORAGE_CDN_URL',
      'STORAGE_TYPE',
      'STORAGE_PUBLIC_URL',
      'STORAGE_S3_BUCKET',
      'STORAGE_S3_ENDPOINT',
      'STORAGE_S3_ACCESS_KEY_ID',
      'STORAGE_S3_SECRET_ACCESS_KEY',
      'AWS_S3_BUCKET',
      'AWS_S3_DOMAIN',
    ] as const;
    const saved = new Map<string, string | undefined>();
    for (const key of trackedKeys) {
      saved.set(key, process.env[key]);
      delete process.env[key];
    }

    try {
      // Simulate tracer.ts loading .env without expanding ${...} before AppModule boots.
      loadDotEnv({ path: envPath });
      expect(process.env.AWS_S3_DOMAIN).toBe('${TEST_STORAGE_CDN_URL}');

      const moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            envFilePath: envPath,
            load: [config],
            expandVariables: true,
          }),
        ],
      }).compile();

      const configService = moduleRef.get(ConfigService);
      const storage = configService.get<Config['storage']>('storage');

      expect(storage?.type).toBe('s3');
      expect(storage?.s3.bucket).toBe('expanded-bucket');
      expect(storage?.publicUrl).toBe('https://assets.example.com');
      expect(storage?.legacyPublicUrls).toEqual(['https://assets.example.com']);

      await moduleRef.close();
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('email configuration wiring', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {});
    jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps SMTP settings separate from the email authentication switch', () => {
    Object.assign(process.env, {
      EMAIL_AUTH_ENABLED: 'false',
      EMAIL_HOST: 'relay',
      EMAIL_PORT: '587',
      EMAIL_ENCRYPTION: 'starttls',
      EMAIL_SENDER: 'Example <mail@localhost>',
      EMAIL_REPLY_TO: 'help@localhost',
    });
    const settings = config();
    expect(settings.auth.email).toEqual({ enabled: false });
    expect(settings.email).toEqual({
      host: 'relay',
      port: 587,
      encryption: 'starttls',
      sender: 'Example <mail@localhost>',
      replyTo: 'help@localhost',
    });
  });

  it('allows a deployment without SMTP but fails startup for partial credentials', () => {
    process.env.EMAIL_AUTH_ENABLED = 'true';
    expect(config().email).toBeNull();
    process.env.EMAIL_HOST = 'relay';
    process.env.EMAIL_USER = 'mailer';
    expect(() => config()).toThrow('EMAIL_PASS');
  });
});
