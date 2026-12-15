import { oEmbedProviders } from '../constants/oembed-providers.constant';
import { toPixels } from '../utils/oembed-size.util';
import { sanitizeOembedHtml } from '../utils/sanitize-embed.util';
import { isMatchUrlPattern } from '@usertour/helpers';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v4 } from 'uuid';
import type { PresignedUploadRequest } from '../types/presigned-upload-request.type';
import { PrismaService } from 'nestjs-prisma';
import { LICENSE_FEATURE_TWO_FACTOR } from '@usertour/constants';
import { LicenseService } from '@/modules/license/services/license.service';
import { AiService } from '@/modules/ai/services/ai.service';
import { configuredOAuthProviders } from '@/modules/integrations/sync/oauth-app-config';

@Injectable()
export class UtilitiesService {
  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly prisma: PrismaService,
    private readonly licenseService: LicenseService,
    private readonly aiService: AiService,
  ) {}

  async createPresignedUrl(_: string, data: PresignedUploadRequest) {
    const { fileName } = data;
    const uuid = v4();
    const key = `${uuid}/${fileName}`;

    const region = this.configService.get('AWS_S3_REGION');
    const endpoint = this.configService.get('AWS_S3_ENDPOINT');
    const accessKeyId = this.configService.get('AWS_S3_ACCESS_KEY_ID');
    const secretAccessKey = this.configService.get('AWS_S3_SECRET_ACCESS_KEY');
    const domain = this.configService.get('AWS_S3_DOMAIN');
    const bucket = this.configService.get('AWS_S3_BUCKET');

    const s3Config: any = {
      region,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    };

    if (endpoint) {
      s3Config.endpoint = endpoint;
    }

    const s3 = new S3Client(s3Config);

    const command = new PutObjectCommand({ Bucket: bucket, Key: key });
    const signedUrl = getSignedUrl(s3, command, { expiresIn: 3600 });
    return { signedUrl, cdnUrl: `${domain}/${key}` };
  }

  async queryOembedInfo(url: string) {
    const endpoints = [];
    for (const provider of oEmbedProviders) {
      const e = provider.endpoints.filter((endpoint) => {
        return endpoint.schemes && isMatchUrlPattern(url, endpoint.schemes, []);
      });
      if (e && e.length > 0) {
        endpoints.push(...e);
      }
    }

    for (let index = 0; index < endpoints.length; index++) {
      const endpoint = endpoints[index];
      let requestUrl = '';
      if (endpoint.url.search('{format}') !== -1) {
        requestUrl = `${endpoint.url.replace('{format}', 'json')}?url=${encodeURIComponent(url)}`;
      } else {
        requestUrl = `${endpoint.url}?url=${encodeURIComponent(url)}&format=json`;
      }
      // A provider answers a url it cannot embed (removed, private, embedding
      // disabled, malformed) with a 4xx, and a photo or link answer carries no
      // markup. Either way the url has no oEmbed answer here: try the next
      // endpoint, then fall through to the empty answer, on which the editor
      // iframes the url directly — the same outcome as a url no provider claims.
      const resp = await this.httpService.axiosRef.get(requestUrl).catch(() => undefined);
      const width = toPixels(resp?.data?.width);
      const height = toPixels(resp?.data?.height);
      const html = sanitizeOembedHtml(resp?.data?.html, { width, height });
      if (html) {
        return {
          html,
          width,
          height,
        };
      }
    }
    return { html: '', width: 0, height: 0 };
  }

  private getAuthProviders(): string[] {
    const providers: string[] = [];

    if (this.configService.get('auth.email.enabled')) {
      providers.push('email');
    }
    if (this.configService.get('auth.google.enabled')) {
      providers.push('google');
    }
    if (this.configService.get('auth.github.enabled')) {
      providers.push('github');
    }

    return providers;
  }

  // `urls` come pre-resolved by the resolver (resolve-origin.ts: configured
  // value first, else derived from the request). ssoCallbackUrl below stays
  // config-only on purpose: its display must match what the OIDC runtime
  // actually sends, not a prettier derivation of it.
  async globalConfig(urls: { apiUrl: string; mcpServerUrl: string }) {
    const isSelfHostedMode = this.configService.get('globalConfig.isSelfHostedMode');
    const { apiUrl, mcpServerUrl } = urls;
    let allowUserRegistration = true;
    let allowProjectLevelSubscriptionManagement = true;
    let needsSystemAdminSetup = false;
    let require2FA = false;

    if (isSelfHostedMode) {
      const setting = await this.prisma.instanceSetting.findUnique({
        where: { key: 'instance' },
        select: {
          allowUserRegistration: true,
          allowProjectLevelSubscriptionManagement: true,
          require2FA: true,
          license: true,
        },
      });
      allowUserRegistration = setting?.allowUserRegistration ?? true;
      allowProjectLevelSubscriptionManagement =
        setting?.allowProjectLevelSubscriptionManagement ?? false;

      // Effective enforcement = admin toggle AND instance license still carries
      // the 2FA feature. Admin enforcement is an instance-level concern and so
      // only honors the instance license — project licenses don't grant the
      // ability to enforce across the whole instance. If the instance license
      // lapses, enforcement degrades to off so users aren't permanently locked
      // out of the app.
      if (setting?.require2FA && setting.license) {
        require2FA = await this.licenseService.hasFeature(
          setting.license,
          LICENSE_FEATURE_TWO_FACTOR,
        );
      }

      const user = await this.prisma.user.findFirst({
        select: { id: true },
      });
      needsSystemAdminSetup = !user;
    }

    return {
      isSelfHostedMode,
      apiUrl,
      mcpServerUrl,
      ssoCallbackUrl: this.configService.get('app.ssoCallbackUrl'),
      allowUserRegistration,
      allowProjectLevelSubscriptionManagement,
      needsSystemAdminSetup,
      require2FA,
      machineTranslationEnabled: this.aiService.isConfigured(),
      projectDeletionEnabled: this.configService.get('projects.deletionEnabled') !== false,
      allowPrivateNetworkEgress: !!this.configService.get('globalConfig.allowPrivateNetworkEgress'),
      authProviders: this.getAuthProviders(),
      configuredOAuthProviders: configuredOAuthProviders(this.configService),
    };
  }
}
