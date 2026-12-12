import { ParamsError } from '@/modules/common/errors/errors';
import { FileStorageService } from '@/modules/file-storage/services/file-storage.service';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { FileModule } from '../file.module';
import { FileService } from './file.service';

describe('FileModule with path-style storage', () => {
  const s3 = {
    region: 'us-east-1',
    endpoint: 'https://storage.example.com',
    bucket: 'assets',
    domain: 'https://cdn.example.com',
    accessKeyId: 'test',
    secretAccessKey: 'test',
    forcePathStyle: true,
  };
  let app: TestingModule;

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          isGlobal: true,
          load: [() => ({ aws: { s3 } })],
        }),
        FileModule,
      ],
    }).compile();
  });

  afterAll(async () => app.close());

  it('keeps the one-hour legacy upload and CDN URL on the same key', async () => {
    const { signedUrl, cdnUrl } = await app.get(FileService).createLegacyUpload('test #1.png');
    const url = new URL(signedUrl);
    expect(url.origin).toBe(s3.endpoint);
    expect(url.pathname).toMatch(/^\/assets\/[a-f0-9-]{36}\/test%20%231\.png$/);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
    expect(cdnUrl).toBe(s3.domain + url.pathname.slice('/assets'.length));
  });

  it('rejects path segments in a legacy filename', async () => {
    await expect(app.get(FileService).createLegacyUpload('../other')).rejects.toBeInstanceOf(
      ParamsError,
    );
  });

  it('only signs temporary keys for managed uploads', async () => {
    const storage = app.get(FileStorageService);
    const signed = await storage.signUpload(
      { owner: { type: 'project', id: 'p1' }, fileId: 'f1' },
      60,
    );
    expect(new URL(signed).pathname).toBe('/assets/temporary/projects/p1/f1/upload');
  });
});
