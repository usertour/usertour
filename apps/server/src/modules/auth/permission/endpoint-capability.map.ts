import { Capability } from '@usertour/types';

/**
 * Maps every role-gated GraphQL resolver endpoint to the capability it
 * requires. Keyed by `'<module>.<method>'` (the resolver class's module
 * directory + the resolver method name).
 *
 * This is the single source of truth for the P2 migration (each endpoint's
 * `@RequirePermission(...)` is taken from here) and for the snapshot
 * baseline test, which asserts that the role set granting each capability
 * (via ROLE_CAPABILITIES) equals the endpoint's current `@Roles` list.
 *
 * NOT yet wired into any guard — endpoints still carry their `@Roles`
 * decorators. This map only records the intended capability per endpoint.
 *
 * The trailing comment on each group is the current `@Roles` set:
 *   R = every role   W = EDITOR+   A = ADMIN+   O = OWNER only
 */
export const ENDPOINT_CAPABILITY: Record<string, Capability> = {
  // projects
  'projects.getProjectConfig': Capability.ProjectRead, // R
  'projects.getProjectLicenseInfo': Capability.BillingRead, // A
  'projects.updateProject': Capability.ProjectManage, // A
  'projects.updateProjectLicense': Capability.BillingManage, // O
  'projects.projectDeletionPreflight': Capability.ProjectDelete, // O
  'projects.requestProjectDeletionCode': Capability.ProjectDelete, // O
  'projects.deleteProject': Capability.ProjectDelete, // O

  // content
  'content.createContent': Capability.ContentCreate, // W
  'content.updateContent': Capability.ContentUpdate, // W
  'content.duplicateContent': Capability.ContentCreate, // W
  'content.getContent': Capability.ContentRead, // R
  'content.createContentVersion': Capability.ContentUpdate, // W
  'content.getContentVersion': Capability.ContentRead, // R
  'content.updateContentVersion': Capability.ContentUpdate, // W
  'content.restoreContentVersion': Capability.ContentUpdate, // W
  'content.publishedContentVersion': Capability.ContentPublish, // W
  'content.unpublishedContentVersion': Capability.ContentPublish, // W
  'content.deleteContent': Capability.ContentDelete, // W
  'content.listContentVersions': Capability.ContentRead, // R
  'content.listContentPublishRecords': Capability.ContentRead, // R
  'content.listVersionLocalizations': Capability.ContentRead, // R
  'content.updateVersionLocalization': Capability.ContentUpdate, // W
  'localizations.translateLocalizationUnits': Capability.ContentUpdate, // W
  'content.queryContent': Capability.ContentRead, // R

  // environments
  'environments.createEnvironments': Capability.EnvironmentManage, // W
  'environments.updateEnvironments': Capability.EnvironmentManage, // W
  'environments.deleteEnvironments': Capability.EnvironmentManage, // W
  'environments.userEnvironments': Capability.EnvironmentRead, // R
  'environments.verifyInstallation': Capability.EnvironmentRead, // R
  'environments.projectHasEnvironmentAccessTokens': Capability.AccessTokenRead, // W
  'environments.listAccessTokens': Capability.AccessTokenRead, // W
  'environments.getAccessToken': Capability.AccessTokenRead, // W
  'environments.createAccessToken': Capability.AccessTokenManage, // W
  'environments.deleteAccessToken': Capability.AccessTokenManage, // W
  'environments.listSigningSecrets': Capability.AccessTokenRead, // W
  'environments.getSigningSecret': Capability.AccessTokenRead, // W
  'environments.createSigningSecret': Capability.AccessTokenManage, // W
  'environments.revokeSigningSecret': Capability.AccessTokenManage, // W
  'environments.setRequireIdentityVerification': Capability.AccessTokenManage, // W
  'environments.getIdentityVerificationStats': Capability.AccessTokenRead, // W
  'environments.validateIdentityToken': Capability.AccessTokenRead, // W

  // biz
  'biz.queryBizUser': Capability.UserRead, // R
  'biz.queryBizCompany': Capability.CompanyRead, // R
  'biz.queryBizUserEvents': Capability.UserRead, // R
  'biz.queryBizCompanyEvents': Capability.CompanyRead, // R
  'biz.createSegment': Capability.SegmentCreate, // W
  'biz.updateSegment': Capability.SegmentUpdate, // W
  'biz.deleteSegment': Capability.SegmentDelete, // W
  'biz.listSegment': Capability.SegmentRead, // R
  'biz.createBizUserOnSegment': Capability.SegmentUpdate, // W
  'biz.deleteBizUserOnSegment': Capability.SegmentUpdate, // W
  'biz.deleteBizUser': Capability.UserDelete, // W
  'biz.deleteBizCompany': Capability.CompanyDelete, // W
  'biz.createBizCompanyOnSegment': Capability.SegmentUpdate, // W
  'biz.deleteBizCompanyOnSegment': Capability.SegmentUpdate, // W

  // integration (all O)
  'integration.listIntegrations': Capability.IntegrationRead,
  'integration.queryIntegrationMessages': Capability.IntegrationRead,
  'integration.upsertIntegration': Capability.IntegrationManage,
  'integration.deleteIntegration': Capability.IntegrationManage,
  'integration.sendIntegrationTestEvent': Capability.IntegrationManage,
  'integration.queryIntegrationSyncedSegments': Capability.IntegrationRead,
  'integration.updateIntegrationInbound': Capability.IntegrationManage,
  'integration.rotateIntegrationInboundToken': Capability.IntegrationManage,
  'integration.updateIntegrationEvents': Capability.IntegrationManage,
  // CRM (ADR 0013)
  'integration.startIntegrationOAuth': Capability.IntegrationManage,
  'integration.disconnectIntegrationOAuth': Capability.IntegrationManage,
  'integration.listIntegrationObjectMappings': Capability.IntegrationRead,
  'integration.listIntegrationRemoteProperties': Capability.IntegrationRead,
  'integration.upsertIntegrationObjectMapping': Capability.IntegrationManage,
  'integration.deleteIntegrationObjectMapping': Capability.IntegrationManage,
  'integration.runIntegrationObjectMappingSync': Capability.IntegrationManage,
  'integration.listIntegrationSyncRuns': Capability.IntegrationRead,

  // webhooks (all O)
  'webhooks.listWebhooks': Capability.WebhookRead,
  'webhooks.getWebhook': Capability.WebhookRead,
  'webhooks.queryWebhookMessages': Capability.WebhookRead,
  'webhooks.createWebhook': Capability.WebhookManage,
  'webhooks.updateWebhook': Capability.WebhookManage,
  'webhooks.deleteWebhook': Capability.WebhookManage,
  'webhooks.rotateWebhookSecret': Capability.WebhookManage,
  'webhooks.sendWebhookTestEvent': Capability.WebhookManage,
  'webhooks.resendWebhookMessage': Capability.WebhookManage,

  // files
  'files.createFileUpload': Capability.FileUpload,
  'files.completeFileUpload': Capability.FileUpload,

  // localizations
  'localizations.createLocalization': Capability.LocalizationCreate, // W
  'localizations.updateLocalization': Capability.LocalizationUpdate, // W
  'localizations.setDefaultLocalization': Capability.LocalizationUpdate, // W
  'localizations.deleteLocalization': Capability.LocalizationDelete, // W
  'localizations.listLocalizations': Capability.LocalizationRead, // R

  // attributes
  'attributes.createAttribute': Capability.AttributeCreate, // W
  'attributes.updateAttribute': Capability.AttributeUpdate, // W
  'attributes.deleteAttribute': Capability.AttributeDelete, // W
  'attributes.listAttributes': Capability.AttributeRead, // R

  // themes
  'themes.createTheme': Capability.ThemeCreate, // W
  'themes.updateTheme': Capability.ThemeUpdate, // W
  'themes.setDefaultTheme': Capability.ThemeUpdate, // W
  'themes.copyTheme': Capability.ThemeCreate, // W
  'themes.deleteTheme': Capability.ThemeDelete, // W
  'themes.getTheme': Capability.ThemeRead, // R
  'themes.listThemes': Capability.ThemeRead, // R

  // references
  'references.listDefinitionReferences': Capability.ContentRead, // R

  // events
  'events.createEvent': Capability.EventCreate, // W
  'events.updateEvent': Capability.EventUpdate, // W
  'events.deleteEvent': Capability.EventDelete, // W
  'events.listEvents': Capability.EventRead, // R
  'events.listAttributeOnEvents': Capability.EventRead, // R

  // analytics
  'analytics.queryContentAnalytics': Capability.AnalyticsRead, // R
  'analytics.queryContentQuestionAnalytics': Capability.AnalyticsRead, // R
  'analytics.queryBizSession': Capability.AnalyticsRead, // R
  'analytics.deleteSession': Capability.SessionManage, // W
  'analytics.endSession': Capability.SessionManage, // W
  'analytics.querySessionDetail': Capability.AnalyticsRead, // R
  'analytics.listSessionsDetail': Capability.AnalyticsRead, // R
  'analytics.querySessionsByExternalId': Capability.AnalyticsRead, // R
  'analytics.queryTooltipTargetMissingSessions': Capability.AnalyticsRead, // R
  'analytics.queryTrackerUsers': Capability.AnalyticsRead, // R

  // team
  'team.getInvites': Capability.TeamRead, // A
  'team.getTeamMembers': Capability.TeamRead, // A
  'team.inviteTeamMember': Capability.TeamManage, // A
  'team.removeTeamMember': Capability.TeamManage, // A
  'team.changeTeamMemberRole': Capability.TeamManage, // A
  'team.transferProjectOwnership': Capability.TeamTransferOwnership, // O
  'team.cancelInvite': Capability.TeamManage, // A
  'team.activeUserProject': Capability.ProjectActivate, // R

  // audit (admin tier)
  'audit.auditLogs': Capability.AuditRead, // A

  // sso (admin tier)
  'sso.createOidcSsoProvider': Capability.SsoManage, // A
  'sso.updateSsoProvider': Capability.SsoManage, // A
  'sso.deleteSsoProvider': Capability.SsoManage, // A
  'sso.listProjectSsoProviders': Capability.SsoRead, // A
  'sso.getProjectSsoSettings': Capability.SsoRead, // A
  'sso.updateProjectSsoSettings': Capability.SsoManage, // A

  // subscription — added after the migration (these endpoints carried no
  // @Roles at all). Checkout/portal act on the project's billing (owner);
  // the subscription/usage reads feed plan gates for every member.
  'subscription.createCheckoutSession': Capability.BillingManage,
  'subscription.createPortalSession': Capability.BillingManage,
  'subscription.getSubscriptionByProjectId': Capability.ProjectRead,
  'subscription.getSubscriptionUsage': Capability.ProjectRead,
};
