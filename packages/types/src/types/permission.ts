/**
 * Canonical role for project membership. Values match the persisted
 * `Role` enum in the server's Prisma schema and the frontend
 * `TeamMemberRole`; those three definitions are consolidated onto this
 * one in a later phase.
 *
 * Strictly nested: VIEWER ⊂ EDITOR ⊂ ADMIN ⊂ OWNER. OWNER is unique per
 * project and only ever assigned by ownership transfer; the other three
 * are invitable.
 */
export enum Role {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  EDITOR = 'EDITOR',
  VIEWER = 'VIEWER',
}

/**
 * Fine-grained, project-scoped capability expressed as `resource:action`.
 *
 * Capabilities are deliberately finer than the three roles: each role maps
 * to a set of capabilities via `ROLE_CAPABILITIES` (in @usertour/constants).
 * Keeping them fine means a future role (e.g. an Editor that can edit but
 * not publish/delete) is just a new row in that matrix — no new capability
 * and no endpoint change.
 *
 * The capability assigned to each existing endpoint is recorded in the
 * server's endpoint→capability map; the role set granting a capability
 * always matches that endpoint's current `@Roles` list (asserted by the
 * snapshot baseline test).
 */
export enum Capability {
  // content
  ContentRead = 'content:read',
  ContentCreate = 'content:create',
  ContentUpdate = 'content:update',
  /**
   * Publish / unpublish. A role holding this WITHOUT
   * `ContentPublishAnyEnvironment` may only publish to the environments on
   * its membership's publish whitelist (`UserOnProject.allowedEnvironmentIds`).
   */
  ContentPublish = 'content:publish',
  /** Publish to every environment, ignoring the membership publish whitelist. */
  ContentPublishAnyEnvironment = 'content:publish-any-environment',
  ContentDelete = 'content:delete',
  // theme
  ThemeRead = 'theme:read',
  ThemeCreate = 'theme:create',
  ThemeUpdate = 'theme:update',
  ThemeDelete = 'theme:delete',
  // attribute
  AttributeRead = 'attribute:read',
  AttributeCreate = 'attribute:create',
  AttributeUpdate = 'attribute:update',
  AttributeDelete = 'attribute:delete',
  // event
  EventRead = 'event:read',
  EventCreate = 'event:create',
  EventUpdate = 'event:update',
  EventDelete = 'event:delete',
  // localization
  LocalizationRead = 'localization:read',
  LocalizationCreate = 'localization:create',
  LocalizationUpdate = 'localization:update',
  LocalizationDelete = 'localization:delete',
  // segment
  SegmentRead = 'segment:read',
  SegmentCreate = 'segment:create',
  SegmentUpdate = 'segment:update',
  SegmentDelete = 'segment:delete',
  // end users (the tracked business users your product onboards)
  UserRead = 'user:read',
  UserWrite = 'user:write',
  UserDelete = 'user:delete',
  // companies
  CompanyRead = 'company:read',
  CompanyWrite = 'company:write',
  CompanyDelete = 'company:delete',
  // content sessions
  SessionRead = 'session:read',
  SessionManage = 'session:manage',
  // analytics
  AnalyticsRead = 'analytics:read',
  // audit log (read-only; owner-only)
  AuditRead = 'audit:read',
  // environment
  EnvironmentRead = 'environment:read',
  EnvironmentManage = 'environment:manage',
  // access token (environment-scoped API keys)
  AccessTokenRead = 'accesstoken:read',
  AccessTokenManage = 'accesstoken:manage',
  // integration
  IntegrationRead = 'integration:read',
  IntegrationManage = 'integration:manage',
  // outbound webhooks
  WebhookRead = 'webhook:read',
  WebhookManage = 'webhook:manage',
  // files (images uploaded to the project's file storage)
  FileUpload = 'file:upload',
  // project
  ProjectRead = 'project:read',
  ProjectActivate = 'project:activate',
  ProjectManage = 'project:manage',
  /** Delete the whole project (soft delete, then purge after a grace period). */
  ProjectDelete = 'project:delete',
  // billing / license
  BillingRead = 'billing:read',
  BillingManage = 'billing:manage',
  // team
  TeamRead = 'team:read',
  /** Invite, change the role of, remove any non-OWNER member. */
  TeamManage = 'team:manage',
  /** Make another member the OWNER (the only way an OWNER is ever assigned). */
  TeamTransferOwnership = 'team:transfer-ownership',
  // sso (single sign-on identity providers)
  SsoRead = 'sso:read',
  SsoManage = 'sso:manage',
}
