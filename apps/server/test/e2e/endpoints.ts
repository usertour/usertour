/**
 * Source of truth for the role-gated GraphQL endpoints, their permission
 * tier (R/W/A/O), and the operation + variable shape to invoke each one. Imported
 * by both:
 *   - permission.e2e-spec.ts (HTTP authorization contract against the test DB)
 *   - scripts in test/smoke/ (manual smoke runs against dev/staging/prod-like
 *     environments using real existing resource ids and tokens)
 *
 * `vars(seed)` takes a generic id map so the same table drives both contexts:
 * e2e passes ids from freshly seeded fixtures, smoke passes ids from env vars
 * pointing at real resources in the target environment.
 *
 * Each row carries its required tier as a literal — keep that the contract,
 * not the server's capability map, so a wrong tier here fails independently of
 * the implementation it's checking.
 */

export const ROLES = ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER', 'NONE', 'ELSEWHERE'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Permission tier (ADR 0014): R = every member, W = EDITOR and above,
 * A = ADMIN and above, O = OWNER only.
 */
export type Tier = 'R' | 'W' | 'A' | 'O';

/**
 * Roles that must be denied at each tier. Two non-member shapes are tested at
 * every tier so the guard's "is a member of this project" check is exercised
 * against both:
 *   - NONE: a user with no memberships anywhere — catches the trivial bug
 *     "guard lets any authenticated user through".
 *   - ELSEWHERE: a user who is OWNER of a *different* project — catches the
 *     cross-project IDOR shape where the guard checks "user has some
 *     membership" without binding it to the resource's owning project.
 */
export const DENY_ROLES: Record<Tier, Role[]> = {
  R: ['NONE', 'ELSEWHERE'],
  W: ['VIEWER', 'NONE', 'ELSEWHERE'],
  A: ['VIEWER', 'EDITOR', 'NONE', 'ELSEWHERE'],
  O: ['VIEWER', 'EDITOR', 'ADMIN', 'NONE', 'ELSEWHERE'],
};

/** Lowest role allowed at each tier — used to assert the query allow direction. */
export const ALLOW_ROLE: Record<Tier, Role> = {
  R: 'VIEWER',
  W: 'EDITOR',
  A: 'ADMIN',
  O: 'OWNER',
};

export type Seed = Record<string, string>;

/** Code of the seeded localization (`seed.localizationId`) — version translations are addressed by code. */
export const TRANSLATION_TARGET_CODE = 'e2e-target';

export interface Endpoint {
  /** `<module>.<method>` — matches the server's capability map for traceability. */
  key: string;
  tier: Tier;
  op: 'query' | 'mutation';
  doc: string;
  /**
   * Build variables for one (endpoint, role) pair. The optional `role`
   * argument exists so destructive mutations can pick a per-role target id
   * (so OWNER and ADMIN don't fight over the same row when the spot-check
   * iterates all 4 roles in sequence). When called without a role, vars
   * returns the OWNER-side ids — which is exactly what e2e wants since it
   * uses fresh fixtures and only asserts the deny direction for W/O
   * mutations.
   */
  vars: (seed: Seed, role?: Role) => Record<string, any>;
  /**
   * Skip the allow direction even for a query — for resolvers that would reach
   * an external service (Salesforce) when actually executed.
   */
  denyOnly?: boolean;
}

/**
 * Per-role id picker for destructive mutations. The spot-check fires every
 * mutation as OWNER then ADMIN against the SAME fixture, so both calls fight
 * over one row if vars doesn't fork; the loser would see the row gone and the
 * guard's scope-resolver would return null, surfacing as a misleading E0013
 * (indistinguishable from a real permission denial). VIEWER and ELSEWHERE
 * never reach the resolver — the guard denies them on role — so their id pick
 * doesn't matter; default to OWNER's so e2e (which passes no role) still
 * resolves to a real id.
 */
const pickByRole = (role: Role | undefined, ids: { owner: string; admin: string }): string =>
  role === 'ADMIN' ? ids.admin : ids.owner;

export const ENDPOINTS: Endpoint[] = [
  // --- projects (scope: project) ---
  {
    key: 'projects.getProjectConfig',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!){getProjectConfig(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'projects.getProjectLicenseInfo',
    tier: 'A',
    op: 'query',
    doc: 'query($p:String!){getProjectLicenseInfo(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'projects.updateProject',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($n:String,$p:String!){updateProject(name:$n,projectId:$p){__typename}}',
    vars: (s) => ({ n: 'e2e', p: s.projectId }),
  },
  {
    key: 'projects.updateProjectLicense',
    tier: 'O',
    op: 'mutation',
    doc: 'mutation($l:String!,$p:String!){updateProjectLicense(license:$l,projectId:$p){__typename}}',
    vars: (s) => ({ l: 'e2e', p: s.projectId }),
  },
  {
    key: 'projects.projectDeletionPreflight',
    tier: 'O',
    op: 'query',
    doc: 'query($p:String!){projectDeletionPreflight(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'projects.requestProjectDeletionCode',
    tier: 'O',
    op: 'mutation',
    doc: 'mutation($p:String!){requestProjectDeletionCode(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    // Smoke runs fire mutations as OWNER for real. A non-numeric code can never
    // match a mailed 6-digit one and the name never matches, so the delete is
    // always rejected after the guard: the role contract is checked, nothing
    // gets deleted.
    key: 'projects.deleteProject',
    tier: 'O',
    op: 'mutation',
    doc: 'mutation($p:String!,$c:String,$t:String){deleteProject(projectId:$p,verificationCode:$c,confirmText:$t){__typename}}',
    vars: (s) => ({ p: s.projectId, c: 'e2e-invalid', t: 'e2e: not the project name' }),
  },

  // --- content (scope: content) ---
  {
    key: 'content.createContent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:ContentInput!){createContent(data:$d){__typename}}',
    vars: (s) => ({ d: { type: 'flow', environmentId: s.environmentId } }),
  },
  {
    key: 'content.updateContent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:ContentUpdateInput!){updateContent(data:$d){__typename}}',
    vars: (s) => ({ d: { contentId: s.contentId, content: {} } }),
  },
  {
    key: 'content.duplicateContent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:ContentDuplicateInput!){duplicateContent(data:$d){__typename}}',
    vars: (s) => ({ d: { contentId: s.contentId } }),
  },
  {
    key: 'content.getContent',
    tier: 'R',
    op: 'query',
    doc: 'query($c:String!){getContent(contentId:$c){__typename}}',
    vars: (s) => ({ c: s.contentId }),
  },
  {
    key: 'content.updateVersionLocalization',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateVersionLocalizationInput!){updateVersionLocalization(data:$d){__typename}}',
    vars: (s) => ({
      d: {
        contentId: s.contentId,
        versionId: s.versionId,
        code: TRANSLATION_TARGET_CODE,
        enabled: true,
      },
    }),
  },
  // updateContentVersion runs BEFORE createContentVersion / restoreContentVersion:
  // those two rewrite Content.editedVersionId, after which an update against
  // the seeded versionId fails `contentVersionIsEditable` with VersionNotEditableError.
  // Same invariant the step / version-localization ops above rely on — kept
  // grouped here for clarity.
  {
    key: 'content.updateContentVersion',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:VersionUpdateInput!){updateContentVersion(data:$d){__typename}}',
    vars: (s) => ({ d: { versionId: s.versionId, content: {} } }),
  },
  {
    key: 'content.createContentVersion',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:ContentVersionInput!){createContentVersion(data:$d){__typename}}',
    vars: (s) => ({ d: { versionId: s.versionId } }),
  },
  {
    key: 'content.getContentVersion',
    tier: 'R',
    op: 'query',
    doc: 'query($v:String!){getContentVersion(versionId:$v){__typename}}',
    vars: (s) => ({ v: s.versionId }),
  },
  {
    key: 'content.restoreContentVersion',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:VersionIdInput!){restoreContentVersion(data:$d){__typename}}',
    vars: (s) => ({ d: { versionId: s.versionId } }),
  },
  {
    key: 'content.publishedContentVersion',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:VersionIdInput!){publishedContentVersion(data:$d){__typename}}',
    // environmentId is GraphQL-nullable but the resolver requires it for the
    // ContentOnEnvironment upsert; passing undefined explodes Prisma → ISE.
    vars: (s) => ({ d: { versionId: s.versionId, environmentId: s.environmentId } }),
  },
  {
    key: 'content.unpublishedContentVersion',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:ContentIdInput!){unpublishedContentVersion(data:$d){__typename}}',
    // environmentId nullable in schema but required by resolver — see
    // publishedContentVersion above for the same reason.
    vars: (s) => ({ d: { contentId: s.contentId, environmentId: s.environmentId } }),
  },
  {
    key: 'content.listContentVersions',
    tier: 'R',
    op: 'query',
    doc: 'query($c:String!){listContentVersions(contentId:$c){__typename}}',
    vars: (s) => ({ c: s.contentId }),
  },
  {
    key: 'content.listVersionLocalizations',
    tier: 'R',
    op: 'query',
    doc: 'query($v:String!){listVersionLocalizations(versionId:$v){__typename}}',
    vars: (s) => ({ v: s.versionId }),
  },
  // deleteContent runs last among the content W-mutations so that the steps /
  // version-localization endpoints above operate on a non-deleted content and
  // exercise their real write paths (instead of bouncing on the post-delete
  // ParamsError guard in contentVersionIsEditable).
  {
    key: 'content.deleteContent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:ContentIdInput!){deleteContent(data:$d){__typename}}',
    vars: (s) => ({ d: { contentId: s.contentId } }),
  },
  {
    key: 'content.queryContent',
    tier: 'R',
    op: 'query',
    doc: 'query($q:ContentQuery){queryContent(query:$q){__typename}}',
    vars: (s) => ({ q: { environmentId: s.environmentId } }),
  },

  {
    key: 'content.listContentPublishRecords',
    tier: 'R',
    op: 'query',
    doc: 'query($c:String!){listContentPublishRecords(contentId:$c){__typename}}',
    vars: (s) => ({ c: s.contentId }),
  },
  // --- environments (scope: project / environment) ---
  {
    key: 'environments.createEnvironments',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateEnvironmentInput!){createEnvironments(data:$d){__typename}}',
    // Per-role name avoids potential (projectId, name) collisions; the
    // project's plan is BUSINESS in spot-check fixtures so the env quota
    // gate doesn't fire — production quotas are themselves the service
    // layer's responsibility to spec separately.
    vars: (s, role) => ({
      d: { name: role === 'ADMIN' ? 'e2e-admin' : 'e2e-owner', projectId: s.projectId },
    }),
  },
  {
    key: 'environments.updateEnvironments',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateEnvironmentInput!){updateEnvironments(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.environmentId, name: 'e2e' } }),
  },
  {
    key: 'environments.deleteEnvironments',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteEnvironmentInput!){deleteEnvironments(data:$d){__typename}}',
    // Per-role victim envs so OWNER and ADMIN both reach the resolver
    // happy path. `s.environmentId` itself stays so the production
    // "can't delete last env" rule still holds for the main env.
    vars: (s, role) => ({
      d: {
        id: pickByRole(role, {
          owner: s.environmentForOwnerDelete,
          admin: s.environmentForAdminDelete,
        }),
      },
    }),
  },
  {
    key: 'environments.userEnvironments',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!){userEnvironments(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'environments.listAccessTokens',
    tier: 'W',
    op: 'query',
    doc: 'query($e:String!){listAccessTokens(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'environments.getAccessToken',
    tier: 'W',
    op: 'query',
    doc: 'query($a:String!,$e:String!){getAccessToken(accessTokenId:$a,environmentId:$e)}',
    vars: (s) => ({ a: s.accessTokenId, e: s.environmentId }),
  },
  {
    key: 'environments.createAccessToken',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($e:String!,$i:CreateAccessTokenInput!){createAccessToken(environmentId:$e,input:$i){__typename}}',
    vars: (s) => ({ e: s.environmentId, i: { name: 'e2e' } }),
  },
  {
    key: 'environments.deleteAccessToken',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($a:String!,$e:String!){deleteAccessToken(accessTokenId:$a,environmentId:$e)}',
    vars: (s) => ({ a: s.accessTokenId, e: s.environmentId }),
  },

  {
    key: 'environments.verifyInstallation',
    tier: 'R',
    op: 'query',
    doc: 'query($e:String!){verifyInstallation(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'environments.projectHasEnvironmentAccessTokens',
    tier: 'W',
    op: 'query',
    doc: 'query($p:String!){projectHasEnvironmentAccessTokens(projectId:$p)}',
    vars: (s) => ({ p: s.projectId }),
  },
  // Identity verification (ADR 0008/0009): environment credentials of the same
  // sensitivity class as access tokens, and they carry the same capabilities.
  {
    key: 'environments.listSigningSecrets',
    tier: 'W',
    op: 'query',
    doc: 'query($e:String!){listSigningSecrets(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'environments.getSigningSecret',
    tier: 'W',
    op: 'query',
    doc: 'query($e:String!,$s:String!){getSigningSecret(environmentId:$e,signingSecretId:$s)}',
    vars: (s) => ({ e: s.environmentId, s: s.signingSecretId }),
  },
  {
    key: 'environments.getIdentityVerificationStats',
    tier: 'W',
    op: 'query',
    doc: 'query($e:String!){getIdentityVerificationStats(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'environments.validateIdentityToken',
    tier: 'W',
    op: 'query',
    doc: 'query($e:String!,$t:String!){validateIdentityToken(environmentId:$e,token:$t){__typename}}',
    // A deliberately invalid token: the diagnosis answers with a reason, so the
    // allow direction never depends on a signed fixture token.
    vars: (s) => ({ e: s.environmentId, t: 'not-a-signed-token' }),
  },
  {
    key: 'environments.createSigningSecret',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($e:String!){createSigningSecret(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'environments.revokeSigningSecret',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($e:String!,$s:String!){revokeSigningSecret(environmentId:$e,signingSecretId:$s)}',
    vars: (s, role) => ({
      e: s.environmentId,
      s: pickByRole(role, {
        owner: s.signingSecretForOwnerRevoke,
        admin: s.signingSecretForAdminRevoke,
      }),
    }),
  },
  {
    key: 'environments.setRequireIdentityVerification',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($e:String!,$r:Boolean!){setRequireIdentityVerification(environmentId:$e,required:$r){__typename}}',
    // false: the smoke fixture must come back as it was found.
    vars: (s) => ({ e: s.environmentId, r: false }),
  },
  // --- biz (scope: environment / segment) ---
  {
    key: 'biz.queryBizUser',
    tier: 'R',
    op: 'query',
    doc: 'query($o:BizOrder!,$q:BizQuery!){queryBizUser(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: { environmentId: s.environmentId },
    }),
  },
  {
    key: 'biz.queryBizCompany',
    tier: 'R',
    op: 'query',
    doc: 'query($o:BizOrder!,$q:BizQuery!){queryBizCompany(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: { environmentId: s.environmentId },
    }),
  },
  {
    key: 'biz.queryBizUserEvents',
    tier: 'R',
    op: 'query',
    doc: 'query($o:BizOrder!,$q:BizEventQuery!){queryBizUserEvents(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: { environmentId: s.environmentId },
    }),
  },
  {
    key: 'biz.queryBizCompanyEvents',
    tier: 'R',
    op: 'query',
    doc: 'query($o:BizOrder!,$q:BizEventQuery!){queryBizCompanyEvents(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: { environmentId: s.environmentId },
    }),
  },
  {
    key: 'biz.createSegment',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreatSegment!){createSegment(data:$d){__typename}}',
    vars: (s) => ({ d: { bizType: 'USER', dataType: 'ALL', environmentId: s.environmentId } }),
  },
  {
    key: 'biz.updateSegment',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateSegment!){updateSegment(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.segmentId } }),
  },
  {
    key: 'biz.deleteSegment',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteSegment!){deleteSegment(data:$d){__typename}}',
    // OWNER and ADMIN each get a dedicated victim segment so both calls hit
    // the resolver. `segmentId` itself stays alive for the four OnSegment ops
    // below — without that, their scope-resolver returns null after OWNER's
    // delete and the rows surface as a misleading E0013 for everyone.
    vars: (s, role) => ({
      d: {
        id: pickByRole(role, { owner: s.segmentForOwnerDelete, admin: s.segmentForAdminDelete }),
      },
    }),
  },
  {
    key: 'biz.listSegment',
    tier: 'R',
    op: 'query',
    doc: 'query($e:String){listSegment(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'biz.createBizUserOnSegment',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateBizUserOnSegment!){createBizUserOnSegment(data:$d){__typename}}',
    vars: (s) => ({ d: { userOnSegment: [{ bizUserId: s.bizUserId, segmentId: s.segmentId }] } }),
  },
  {
    key: 'biz.deleteBizUserOnSegment',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteBizUserOnSegment!){deleteBizUserOnSegment(data:$d){__typename}}',
    vars: (s) => ({ d: { bizUserIds: [s.bizUserId], segmentId: s.segmentId } }),
  },
  {
    key: 'biz.deleteBizUser',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:BizUserOrCompanyIdsInput!){deleteBizUser(data:$d){__typename}}',
    // Per-role victim; `bizUserId` itself stays alive as FK target for the
    // protected sessions further down (analytics.deleteSession / endSession
    // build on a session whose bizUser must not be cascade-deleted).
    vars: (s, role) => ({
      d: {
        environmentId: s.environmentId,
        ids: [pickByRole(role, { owner: s.bizUserForOwnerDelete, admin: s.bizUserForAdminDelete })],
      },
    }),
  },
  {
    key: 'biz.deleteBizCompany',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:BizUserOrCompanyIdsInput!){deleteBizCompany(data:$d){__typename}}',
    vars: (s, role) => ({
      d: {
        environmentId: s.environmentId,
        ids: [
          pickByRole(role, {
            owner: s.bizCompanyForOwnerDelete,
            admin: s.bizCompanyForAdminDelete,
          }),
        ],
      },
    }),
  },
  {
    key: 'biz.createBizCompanyOnSegment',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateBizCompanyOnSegment!){createBizCompanyOnSegment(data:$d){__typename}}',
    vars: (s) => ({
      d: { companyOnSegment: [{ bizCompanyId: s.bizCompanyId, segmentId: s.segmentId }] },
    }),
  },
  {
    key: 'biz.deleteBizCompanyOnSegment',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteBizCompanyOnSegment!){deleteBizCompanyOnSegment(data:$d){__typename}}',
    vars: (s) => ({ d: { bizCompanyIds: [s.bizCompanyId], segmentId: s.segmentId } }),
  },

  // --- integration (all W — editor tier; scope: integration) ---
  {
    key: 'integration.listIntegrations',
    tier: 'W',
    op: 'query',
    doc: 'query($e:String!){listIntegrations(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'integration.queryIntegrationMessages',
    tier: 'W',
    op: 'query',
    doc: 'query($i:String!){queryIntegrationMessages(integrationId:$i){totalCount}}',
    vars: (s) => ({ i: s.integrationId }),
  },
  {
    key: 'integration.upsertIntegration',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpsertIntegrationInput!){upsertIntegration(data:$d){__typename}}',
    vars: (s) => ({ d: { environmentId: s.environmentId, provider: 'amplitude', key: 'e2e-key' } }),
  },
  {
    key: 'integration.deleteIntegration',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:IntegrationIdInput!){deleteIntegration(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.integrationId } }),
  },
  {
    key: 'integration.sendIntegrationTestEvent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:IntegrationIdInput!){sendIntegrationTestEvent(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.integrationId } }),
  },
  {
    key: 'integration.startIntegrationOAuth',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:StartIntegrationOAuthInput!){startIntegrationOAuth(data:$d){__typename}}',
    vars: (s) => ({ d: { environmentId: s.environmentId, provider: 'hubspot' } }),
  },
  {
    key: 'integration.disconnectIntegrationOAuth',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:IntegrationIdInput!){disconnectIntegrationOAuth(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.integrationId } }),
  },
  {
    key: 'integration.listIntegrationObjectMappings',
    tier: 'W',
    op: 'query',
    doc: 'query($i:String!){listIntegrationObjectMappings(integrationId:$i){__typename}}',
    vars: (s) => ({ i: s.integrationId }),
  },
  {
    key: 'integration.listIntegrationSyncRuns',
    tier: 'W',
    op: 'query',
    doc: 'query($i:String!){listIntegrationSyncRuns(integrationId:$i){__typename}}',
    vars: (s) => ({ i: s.integrationId }),
  },
  {
    key: 'integration.listIntegrationRemoteProperties',
    tier: 'W',
    op: 'query',
    // Allow direction skipped: reaches the provider's API.
    denyOnly: true,
    doc: 'query($i:String!,$o:SyncRemoteObject!){listIntegrationRemoteProperties(integrationId:$i,remoteObject:$o){__typename}}',
    vars: (s) => ({ i: s.integrationId, o: 'contact' }),
  },
  {
    key: 'integration.updateIntegrationEvents',
    tier: 'W',
    op: 'mutation',
    // Allow direction skipped: the fixture is an analytics row, which the setting refuses.
    denyOnly: true,
    doc: 'mutation($d:UpdateIntegrationEventsInput!){updateIntegrationEvents(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.integrationId, enabled: true } }),
  },
  {
    key: 'integration.upsertIntegrationObjectMapping',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpsertIntegrationObjectMappingInput!){upsertIntegrationObjectMapping(data:$d){__typename}}',
    vars: (s) => ({
      d: {
        integrationId: s.integrationId,
        remoteObject: 'contact',
        localObject: 'user',
        matchStrategy: 'email',
        inboundFields: [],
        outboundFields: [],
      },
    }),
  },
  {
    key: 'integration.deleteIntegrationObjectMapping',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:IntegrationObjectMappingIdInput!){deleteIntegrationObjectMapping(data:$d)}',
    vars: (s) => ({ d: { integrationId: s.integrationId, id: 'missing' } }),
  },
  {
    key: 'integration.runIntegrationObjectMappingSync',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:IntegrationObjectMappingIdInput!){runIntegrationObjectMappingSync(data:$d){__typename}}',
    vars: (s) => ({ d: { integrationId: s.integrationId, id: 'missing' } }),
  },
  {
    key: 'integration.queryIntegrationSyncedSegments',
    tier: 'W',
    op: 'query',
    doc: 'query($i:String!){queryIntegrationSyncedSegments(integrationId:$i){__typename}}',
    vars: (s) => ({ i: s.integrationId }),
  },
  {
    key: 'integration.updateIntegrationInbound',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateIntegrationInboundInput!){updateIntegrationInbound(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.integrationId, enabled: true } }),
  },
  {
    key: 'integration.rotateIntegrationInboundToken',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:IntegrationIdInput!){rotateIntegrationInboundToken(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.integrationId } }),
  },

  // --- localizations (scope: localization) ---
  {
    key: 'localizations.translateLocalizationUnits',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:TranslateLocalizationUnitsInput!){translateLocalizationUnits(data:$d){__typename}}',
    vars: (s) => ({
      d: {
        versionId: s.versionId,
        localizationId: s.localizationId,
        units: [{ path: '0.0.0:button.text', sourceText: 'Next' }],
      },
    }),
  },
  {
    key: 'localizations.createLocalization',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateLocalizationInput!){createLocalization(data:$d){__typename}}',
    // Per-role locale/code so OWNER and ADMIN don't both try to create
    // the same row — without forking, ADMIN sees E0048 (post-guard dup),
    // which is correct behavior but obscures the permission signal.
    vars: (s, role) => {
      const tag = role === 'ADMIN' ? 'admin' : 'owner';
      return {
        d: { code: `e2e-${tag}`, locale: `e2e-${tag}`, name: `e2e-${tag}`, projectId: s.projectId },
      };
    },
  },
  {
    key: 'localizations.updateLocalization',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateLocalizationInput!){updateLocalization(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.localizationId } }),
  },
  {
    key: 'localizations.setDefaultLocalization',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($id:String!){setDefaultLocalization(id:$id){__typename}}',
    vars: (s) => ({ id: s.localizationId }),
  },
  {
    key: 'localizations.deleteLocalization',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteLocalizationInput!){deleteLocalization(data:$d){__typename}}',
    // Non-default per-role victims so the production "can't delete default
    // localization" rule doesn't fire here — that rule belongs in a
    // service-level spec, not in a permission smoke check.
    vars: (s, role) => ({
      d: {
        id: pickByRole(role, {
          owner: s.localizationForOwnerDelete,
          admin: s.localizationForAdminDelete,
        }),
      },
    }),
  },
  {
    key: 'localizations.listLocalizations',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!){listLocalizations(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },

  // --- attributes (scope: attribute) ---
  {
    key: 'attributes.createAttribute',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateAttributeInput!){createAttribute(data:$d){__typename}}',
    vars: (s, role) => ({
      d: {
        bizType: 1,
        // (projectId, bizType, codeName) is unique; per-role codeName
        // keeps OWNER and ADMIN from colliding on E0048.
        codeName: role === 'ADMIN' ? 'e2e_attr_admin' : 'e2e_attr_owner',
        dataType: 1,
        description: 'e2e',
        displayName: 'e2e',
        projectId: s.projectId,
      },
    }),
  },
  {
    key: 'attributes.updateAttribute',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateAttributeInput!){updateAttribute(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.attributeId } }),
  },
  {
    key: 'attributes.deleteAttribute',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteAttributeInput!){deleteAttribute(data:$d){__typename}}',
    vars: (s, role) => ({
      d: {
        id: pickByRole(role, {
          owner: s.attributeForOwnerDelete,
          admin: s.attributeForAdminDelete,
        }),
      },
    }),
  },
  {
    key: 'attributes.listAttributes',
    tier: 'R',
    op: 'query',
    doc: 'query($b:AttributeBizType!,$p:String!){listAttributes(bizType:$b,projectId:$p){__typename}}',
    vars: (s) => ({ b: 1, p: s.projectId }),
  },

  // --- themes (scope: theme) ---
  {
    key: 'themes.createTheme',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateThemeInput!){createTheme(data:$d){__typename}}',
    vars: (s, role) => ({
      d: {
        isDefault: false,
        name: role === 'ADMIN' ? 'e2e-theme-admin' : 'e2e-theme-owner',
        projectId: s.projectId,
        settings: {},
      },
    }),
  },
  {
    key: 'themes.updateTheme',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateThemeInput!){updateTheme(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.themeId } }),
  },
  {
    key: 'themes.setDefaultTheme',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($t:String!){setDefaultTheme(themeId:$t){__typename}}',
    vars: (s) => ({ t: s.themeId }),
  },
  {
    key: 'themes.copyTheme',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CopyThemeInput!){copyTheme(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.themeId, name: 'e2e-copy' } }),
  },
  {
    key: 'themes.deleteTheme',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteThemeInput!){deleteTheme(data:$d){__typename}}',
    // Non-default per-role victims so the "can't delete default theme"
    // rule (the service layer's job to spec) doesn't fire here.
    vars: (s, role) => ({
      d: {
        id: pickByRole(role, { owner: s.themeForOwnerDelete, admin: s.themeForAdminDelete }),
      },
    }),
  },
  {
    key: 'themes.getTheme',
    tier: 'R',
    op: 'query',
    doc: 'query($t:String!){getTheme(themeId:$t){__typename}}',
    vars: (s) => ({ t: s.themeId }),
  },
  {
    key: 'themes.listThemes',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!){listThemes(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },

  // --- references (scope: project) ---
  {
    key: 'references.listDefinitionReferences',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!,$k:String!,$i:String!){listDefinitionReferences(projectId:$p,kind:$k,id:$i){__typename}}',
    vars: (s) => ({ p: s.projectId, k: 'attribute', i: s.attributeId }),
  },

  // --- events (scope: event) ---
  {
    key: 'events.createEvent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateEventInput!){createEvent(data:$d){__typename}}',
    vars: (s, role) => ({
      d: {
        attributeIds: [],
        // (projectId, codeName) is unique; per-role codeName avoids the
        // collision that would otherwise surface as E0048 for ADMIN.
        codeName: role === 'ADMIN' ? 'e2e_event_admin' : 'e2e_event_owner',
        displayName: 'e2e',
        projectId: s.projectId,
      },
    }),
  },
  {
    key: 'events.updateEvent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateEventInput!){updateEvent(data:$d){__typename}}',
    // attributeIds is the full set the event carries, required on update.
    vars: (s) => ({ d: { id: s.eventId, attributeIds: [] } }),
  },
  {
    key: 'events.deleteEvent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:DeleteEventInput!){deleteEvent(data:$d){__typename}}',
    vars: (s, role) => ({
      d: {
        id: pickByRole(role, { owner: s.eventForOwnerDelete, admin: s.eventForAdminDelete }),
      },
    }),
  },
  {
    key: 'events.listEvents',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!){listEvents(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'events.listAttributeOnEvents',
    tier: 'R',
    op: 'query',
    doc: 'query($e:String!){listAttributeOnEvents(eventId:$e){__typename}}',
    vars: (s) => ({ e: s.eventId }),
  },

  // --- analytics (scope: content / environment / session) ---
  {
    key: 'analytics.queryContentAnalytics',
    tier: 'R',
    op: 'query',
    doc: 'query($c:String!,$ed:String!,$ev:String!,$sd:String!,$tz:String!){queryContentAnalytics(contentId:$c,endDate:$ed,environmentId:$ev,startDate:$sd,timezone:$tz){__typename}}',
    vars: (s) => ({
      c: s.contentId,
      ed: '2020-01-31',
      ev: s.environmentId,
      sd: '2020-01-01',
      tz: 'UTC',
    }),
  },
  {
    key: 'analytics.queryContentQuestionAnalytics',
    tier: 'R',
    op: 'query',
    doc: 'query($c:String!,$ed:String!,$ev:String!,$sd:String!,$tz:String!){queryContentQuestionAnalytics(contentId:$c,endDate:$ed,environmentId:$ev,startDate:$sd,timezone:$tz)}',
    vars: (s) => ({
      c: s.contentId,
      ed: '2020-01-31',
      ev: s.environmentId,
      sd: '2020-01-01',
      tz: 'UTC',
    }),
  },
  {
    key: 'analytics.queryBizSession',
    tier: 'R',
    op: 'query',
    doc: 'query($o:AnalyticsOrder!,$q:AnalyticsQuery!){queryBizSession(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: {
        contentId: s.contentId,
        endDate: '2020-01-31',
        environmentId: s.environmentId,
        startDate: '2020-01-01',
        timezone: 'UTC',
      },
    }),
  },
  {
    key: 'analytics.deleteSession',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($s:String!){deleteSession(sessionId:$s)}',
    // OWNER and ADMIN each get their own session. `sessionId` itself is left
    // alone for analytics.querySessionDetail (R) — that runs in the earlier
    // R-query block so the cascade order is fine.
    vars: (s, role) => ({
      s: pickByRole(role, { owner: s.sessionForOwnerDelete, admin: s.sessionForAdminDelete }),
    }),
  },
  {
    key: 'analytics.endSession',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($s:String!){endSession(sessionId:$s)}',
    // Separate sessions again — endSession on a deleted session would surface
    // as a scope-null E0013 just like the deleteSession case.
    vars: (s, role) => ({
      s: pickByRole(role, { owner: s.sessionForOwnerEnd, admin: s.sessionForAdminEnd }),
    }),
  },
  {
    key: 'analytics.querySessionDetail',
    tier: 'R',
    op: 'query',
    doc: 'query($s:String!){querySessionDetail(sessionId:$s){__typename}}',
    vars: (s) => ({ s: s.sessionId }),
  },
  {
    key: 'analytics.listSessionsDetail',
    tier: 'R',
    op: 'query',
    doc: 'query($o:AnalyticsOrder!,$q:AnalyticsQuery!){listSessionsDetail(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: {
        contentId: s.contentId,
        endDate: '2020-01-31',
        environmentId: s.environmentId,
        startDate: '2020-01-01',
        timezone: 'UTC',
      },
    }),
  },
  {
    key: 'analytics.querySessionsByExternalId',
    tier: 'R',
    op: 'query',
    doc: 'query($o:AnalyticsOrder!,$q:SessionQuery!){querySessionsByExternalId(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: { environmentId: s.environmentId },
    }),
  },
  {
    key: 'analytics.queryTooltipTargetMissingSessions',
    tier: 'R',
    op: 'query',
    doc: 'query($o:AnalyticsOrder!,$q:TooltipTargetMissingQuery!){queryTooltipTargetMissingSessions(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: {
        contentId: s.contentId,
        endDate: '2020-01-31',
        environmentId: s.environmentId,
        startDate: '2020-01-01',
        stepCvid: 'e2e',
        timezone: 'UTC',
      },
    }),
  },
  {
    key: 'analytics.queryTrackerUsers',
    tier: 'R',
    op: 'query',
    doc: 'query($o:AnalyticsOrder!,$q:AnalyticsQuery!){queryTrackerUsers(orderBy:$o,query:$q){__typename}}',
    vars: (s) => ({
      o: { direction: 'asc', field: 'createdAt' },
      q: {
        contentId: s.contentId,
        endDate: '2020-01-31',
        environmentId: s.environmentId,
        startDate: '2020-01-01',
        timezone: 'UTC',
      },
    }),
  },

  // --- team (scope: project) ---
  {
    key: 'team.getInvites',
    tier: 'A',
    op: 'query',
    doc: 'query($p:String!){getInvites(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'team.getTeamMembers',
    tier: 'A',
    op: 'query',
    doc: 'query($p:String!){getTeamMembers(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'team.inviteTeamMember',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($d:InviteTeamMemberInput!){inviteTeamMember(data:$d)}',
    // A-tier; only ADMIN/OWNER reach the resolver. The literal email used to
    // collide with the prep-seeded invite (E0015 = TeamMemberLimit was a
    // red herring caused by HOBBY's teamMemberLimit=1 + 4 seeded members;
    // the BUSINESS subscription now keeps the count check out of the way).
    // Per-role tag is for symmetry with the rest of the table.
    // class-validator's @IsEmail rejects single-label TLDs like
    // "test.local" → E1017. Use a real-looking TLD.
    vars: (s, role) => ({
      d: {
        email: `e2e-${role === 'OWNER' ? 'owner' : 'other'}@test.example.com`,
        name: 'e2e',
        projectId: s.projectId,
        role: 'VIEWER',
      },
    }),
  },
  {
    key: 'team.removeTeamMember',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($d:RemoveTeamMemberInput!){removeTeamMember(data:$d)}',
    vars: (s) => ({ d: { projectId: s.projectId, userId: s.removableUserId } }),
  },
  {
    key: 'team.changeTeamMemberRole',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($d:ChangeTeamMemberRoleInput!){changeTeamMemberRole(data:$d)}',
    // A dedicated target — `removableUserId` is what team.removeTeamMember
    // consumes earlier in the A block, so reusing it here would always
    // resolve to "user not found" (ParamsError).
    vars: (s) => ({
      d: { projectId: s.projectId, role: 'ADMIN', userId: s.removableUserForChangeRole },
    }),
  },
  {
    key: 'team.transferProjectOwnership',
    tier: 'O',
    op: 'mutation',
    doc: 'mutation($d:TransferProjectOwnershipInput!){transferProjectOwnership(data:$d)}',
    vars: (s) => ({ d: { projectId: s.projectId, userId: s.removableUserForChangeRole } }),
  },
  {
    key: 'team.cancelInvite',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($d:CancelInviteInput!){cancelInvite(data:$d)}',
    vars: (s) => ({ d: { inviteId: s.inviteId, projectId: s.projectId } }),
  },
  {
    key: 'team.activeUserProject',
    tier: 'R',
    op: 'mutation',
    doc: 'mutation($d:ActiveUserProjectInput!){activeUserProject(data:$d)}',
    vars: (s) => ({ d: { projectId: s.projectId, userId: 'e2e' } }),
  },
  // --- subscription (scope: project) ---
  // The subscription/usage reads feed every member's plan gates; checkout and
  // portal spend against the OWNER's Stripe customer. This resolver once had
  // no guard at all — these rows are the regression test for that.
  {
    key: 'subscription.getSubscriptionByProjectId',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!){getSubscriptionByProjectId(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'subscription.getSubscriptionUsage',
    tier: 'R',
    op: 'query',
    doc: 'query($p:String!){getSubscriptionUsage(projectId:$p)}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'subscription.createCheckoutSession',
    tier: 'O',
    op: 'mutation',
    doc: 'mutation($d:CreateCheckoutSessionRequest!){createCheckoutSession(data:$d)}',
    vars: (s) => ({ d: { projectId: s.projectId, planType: 'starter', interval: 'monthly' } }),
  },
  {
    key: 'subscription.createPortalSession',
    tier: 'O',
    op: 'mutation',
    doc: 'mutation($p:String!){createPortalSession(projectId:$p)}',
    vars: (s) => ({ p: s.projectId }),
  },
  // --- webhooks (all W — editor tier, ADR 0014; scope: webhook) ---
  {
    key: 'webhooks.listWebhooks',
    tier: 'W',
    op: 'query',
    doc: 'query($e:String!){listWebhooks(environmentId:$e){__typename}}',
    vars: (s) => ({ e: s.environmentId }),
  },
  {
    key: 'webhooks.getWebhook',
    tier: 'W',
    op: 'query',
    doc: 'query($i:String!){getWebhook(id:$i){__typename}}',
    vars: (s) => ({ i: s.webhookId }),
  },
  {
    key: 'webhooks.queryWebhookMessages',
    tier: 'W',
    op: 'query',
    doc: 'query($w:String!){queryWebhookMessages(webhookId:$w){__typename}}',
    vars: (s) => ({ w: s.webhookId }),
  },
  {
    key: 'webhooks.createWebhook',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateWebhookInput!){createWebhook(data:$d){__typename}}',
    // example.com: the smoke run must not make a delivery land somewhere real.
    vars: (s) => ({
      d: {
        environmentId: s.environmentId,
        url: 'https://example.com/hooks/spot-check',
        topics: ['content.published'],
      },
    }),
  },
  {
    key: 'webhooks.updateWebhook',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:UpdateWebhookInput!){updateWebhook(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.webhookId, description: 'spot-check' } }),
  },
  {
    key: 'webhooks.rotateWebhookSecret',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:WebhookIdInput!){rotateWebhookSecret(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.webhookId } }),
  },
  {
    key: 'webhooks.sendWebhookTestEvent',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:WebhookIdInput!){sendWebhookTestEvent(data:$d){__typename}}',
    vars: (s) => ({ d: { id: s.webhookId } }),
  },
  {
    key: 'webhooks.resendWebhookMessage',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:WebhookMessageInput!){resendWebhookMessage(data:$d){__typename}}',
    vars: (s) => ({ d: { webhookId: s.webhookId, messageId: s.webhookMessageId } }),
  },
  {
    key: 'webhooks.deleteWebhook',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:WebhookIdInput!){deleteWebhook(data:$d){__typename}}',
    vars: (s, role) => ({
      d: {
        id: pickByRole(role, { owner: s.webhookForOwnerDelete, admin: s.webhookForAdminDelete }),
      },
    }),
  },

  // --- files (create: scope project; complete: scope file) ---
  {
    key: 'files.createFileUpload',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($d:CreateFileUploadInput!){createFileUpload(data:$d){__typename}}',
    vars: (s) => ({
      d: { projectId: s.projectId, purpose: 'CONTENT_IMAGE', contentType: 'image/png', size: 1024 },
    }),
  },
  {
    // Consumes its fixture: completing an upload that never reached storage
    // deletes the row.
    key: 'files.completeFileUpload',
    tier: 'W',
    op: 'mutation',
    doc: 'mutation($f:String!){completeFileUpload(fileId:$f){__typename}}',
    vars: (s, role) => ({
      f: pickByRole(role, { owner: s.fileForOwnerComplete, admin: s.fileForAdminComplete }),
    }),
  },

  // --- audit (scope: project) ---
  {
    key: 'audit.auditLogs',
    tier: 'A',
    op: 'query',
    doc: 'query($p:String!){auditLogs(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
    // The permission guard runs first (so every denial here is real), but an
    // ALLOWED caller then hits the license gate (E0043) — the fixture has no
    // signed license, so the allow direction would assert nothing.
    denyOnly: true,
  },

  // --- sso (scope: project / sso) ---
  {
    key: 'sso.listProjectSsoProviders',
    tier: 'A',
    op: 'query',
    doc: 'query($p:String!){listProjectSsoProviders(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'sso.getProjectSsoSettings',
    tier: 'A',
    op: 'query',
    doc: 'query($p:String!){getProjectSsoSettings(projectId:$p){__typename}}',
    vars: (s) => ({ p: s.projectId }),
  },
  {
    key: 'sso.createOidcSsoProvider',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($p:String!,$i:CreateOidcSsoProviderInput!){createOidcSsoProvider(projectId:$p,input:$i){__typename}}',
    vars: (s) => ({
      p: s.projectId,
      i: {
        name: 'spot-check',
        issuer: 'https://idp.example.com/spot-check',
        clientId: 'spot-check',
        clientSecret: 'spot-check',
      },
    }),
  },
  {
    key: 'sso.updateSsoProvider',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($i:String!,$in:UpdateSsoProviderInput!){updateSsoProvider(id:$i,input:$in){__typename}}',
    vars: (s) => ({ i: s.ssoProviderId, in: { name: 'spot-check' } }),
  },
  {
    key: 'sso.updateProjectSsoSettings',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($p:String!,$i:UpdateProjectSsoSettingsInput!){updateProjectSsoSettings(projectId:$p,input:$i){__typename}}',
    // requireSso false: force-SSO would lock the fixture's own members out.
    vars: (s) => ({ p: s.projectId, i: { requireSso: false } }),
  },
  {
    key: 'sso.deleteSsoProvider',
    tier: 'A',
    op: 'mutation',
    doc: 'mutation($i:String!){deleteSsoProvider(id:$i)}',
    vars: (s, role) => ({
      i: pickByRole(role, {
        owner: s.ssoProviderForOwnerDelete,
        admin: s.ssoProviderForAdminDelete,
      }),
    }),
  },
];
