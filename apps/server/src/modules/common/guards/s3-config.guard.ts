import { StorageUnavailableError } from '../errors/errors';
import type { Config } from '../types/config.type';
import { CanActivate, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class S3ConfigGuard implements CanActivate {
  constructor(private configService: ConfigService) {}

  canActivate(): boolean {
    // Validate S3 configuration (endpoint is optional)
    const storage = this.configService.get<Config['storage']>('storage');
    const { region, accessKeyId, secretAccessKey, bucket } = storage?.s3 ?? {};

    if (storage?.type !== 's3' || !region || !accessKeyId || !secretAccessKey || !bucket) {
      throw new StorageUnavailableError();
    }

    return true;
  }
}
