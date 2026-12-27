import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType('GlobalConfig')
export class GlobalConfigDTO {
  @Field(() => Boolean)
  isSelfHostedMode: boolean;

  // URLs are strings. Optional legal links default to '' and are never inferred.
  @Field(() => String)
  apiUrl: string;

  /** Full public MCP endpoint (Settings -> MCP shows it verbatim). */
  @Field(() => String)
  mcpServerUrl: string;

  @Field(() => String)
  ssoCallbackUrl: string;

  @Field(() => String)
  termsOfServiceUrl: string;

  @Field(() => String)
  privacyPolicyUrl: string;

  @Field(() => Boolean)
  allowUserRegistration: boolean;

  @Field(() => Boolean)
  allowProjectLevelSubscriptionManagement: boolean;

  @Field(() => Boolean)
  needsSystemAdminSetup: boolean;

  @Field(() => Boolean)
  require2FA: boolean;

  @Field(() => Boolean)
  machineTranslationEnabled: boolean;

  /**
   * File storage works (S3, or the local disk fallback). The web disables
   * every image upload entry point when off; the server refuses uploads either way.
   */
  @Field(() => Boolean)
  fileUploadEnabled: boolean;

  /**
   * PROJECT_DELETION_ENABLED: owners may delete their projects. The web
   * hides the Danger zone when off; the server refuses the endpoints either way.
   */
  @Field(() => Boolean)
  projectDeletionEnabled: boolean;

  /**
   * ALLOW_PRIVATE_NETWORK_EGRESS: outbound targets (webhooks, SSO discovery)
   * may be private / non-HTTPS. The web mirrors it to relax the HTTPS-only
   * hint on webhook URLs — the server enforces either way.
   */
  @Field(() => Boolean)
  allowPrivateNetworkEgress: boolean;

  @Field(() => [String])
  authProviders: string[];

  /**
   * CRM providers whose OAuth app credentials are configured on this server
   * (ADR 0013 §2). The web hides Connect and explains the setup step for the
   * rest — relevant to self-hosted instances, which register their own app.
   */
  @Field(() => [String])
  configuredOAuthProviders: string[];
}
