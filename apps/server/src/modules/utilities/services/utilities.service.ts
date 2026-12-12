import { oEmbedProviders } from '../constants/oembed-providers.constant';
import { toPixels } from '../utils/oembed-size.util';
import { isMatchUrlPattern } from '@usertour/helpers';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
      const html = resp?.data?.html;
      if (typeof html === 'string' && html) {
        return {
          html,
          width: toPixels(resp.data.width),
          height: toPixels(resp.data.height),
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

    // Partial storage configuration must surface an upload error, never
    // silently switch a failed upload to inline data.
    const s3 = this.configService.get('aws.s3');
    const configured =
      s3 &&
      [s3.region, s3.endpoint, s3.accessKeyId, s3.secretAccessKey, s3.bucket, s3.domain].some(
        Boolean,
      );
    return {
      imageUploadMode: s3?.managedUploadsEnabled ? 'managed' : configured ? 'legacy' : 'inline',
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
