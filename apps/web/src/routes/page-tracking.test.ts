import { ContentTypeName } from '@usertour/types';
import {
  createDashboardPageTracker,
  type DashboardRouteState,
  evaluateAuthGuard,
  matchDashboardPage,
} from './page-tracking';

// Mock layout shells and icons so we can import the REAL route table (`./config`)
// and REAL settings section registry (`@/pages/settings/registry`) in Jest's node
// environment without pulling in browser UI components.
const stubComponent = () => null;

jest.mock('@usertour/icons', () => new Proxy({}, { get: () => stubComponent }));
jest.mock('@/pages/layouts/components/admin-layout', () => ({
  AdminProvidersOutlet: stubComponent,
}));
jest.mock('@/pages/layouts/admin-builder-layout', () => ({ AdminBuilderLayout: stubComponent }));
jest.mock('@/pages/layouts/admin-settings-layout', () => ({ AdminSettingsLayout: stubComponent }));
jest.mock('@/pages/layouts/admin-shell', () => ({
  AdminShell: stubComponent,
  AdminShellMuted: stubComponent,
}));
jest.mock('@/pages/layouts/auth', () => ({ AuthLayout: stubComponent }));
jest.mock('@/pages/admin/layout', () => ({ SystemAdminLayout: stubComponent }));
jest.mock('./auth-guard', () => ({ AuthGuard: stubComponent }));
jest.mock('./landing-redirect', () => ({ LandingRedirect: stubComponent }));
jest.mock('./not-found', () => ({ NotFound: stubComponent }));

import { findSettingsSection, SETTINGS_SECTIONS } from '@/pages/settings/registry';
import config from './config';

const isKnownSettingsSection = (key: string | undefined): boolean =>
  key !== undefined && findSettingsSection(key)?.key === key;

function baseState(overrides: Partial<DashboardRouteState> = {}): DashboardRouteState {
  return {
    pathname: '/env/env-1/flows',
    userId: 'user-1',
    twoFactorEnabled: true,
    projectId: 'project-1',
    projectsKnown: true,
    globalConfig: { needsSystemAdminSetup: false, require2FA: false },
    globalConfigLoading: false,
    ...overrides,
  };
}

describe('route sanitization against real route config', () => {
  it.each([
    {
      pathname: '/auth/invite/SECRET_INVITE_999',
      template: '/auth/invite/:inviteCode',
      secret: 'SECRET_INVITE_999',
    },
    {
      pathname: '/auth/password-reset/RESET_TOKEN_SECRET',
      template: '/auth/password-reset/:code',
      secret: 'RESET_TOKEN_SECRET',
    },
    {
      pathname: '/auth/registration/REG_CODE_SECRET',
      template: '/auth/registration/:registrationCode',
      secret: 'REG_CODE_SECRET',
    },
    {
      pathname: '/auth/sso/proj_secret_42',
      template: '/auth/sso/:projectId',
      secret: 'proj_secret_42',
    },
    {
      pathname: '/env/env_secret_1/users',
      template: '/env/:envId/users',
      secret: 'env_secret_1',
    },
    {
      pathname: '/env/env_secret_1/user/usr_secret_9',
      template: '/env/:envId/user/:userId',
      secret: 'usr_secret_9',
    },
    {
      pathname: '/env/env_secret_1/flows/cnt_secret_8/detail',
      template: '/env/:envId/flows/:contentId/:type',
      secret: 'cnt_secret_8',
    },
    {
      pathname: '/env/env_secret_1/flows/cnt_secret_8/builder/step-secret-1/nested',
      template: '/env/:envId/flows/:contentId/builder/*',
      secret: 'step-secret-1',
    },
    {
      pathname: '/env/env_secret_1/unknown-secret-type',
      template: '/env/:envId/:contentType',
      secret: 'unknown-secret-type',
    },
    {
      pathname: '/project/proj_secret_42/settings/account',
      template: '/project/:projectId/settings/account',
      secret: 'proj_secret_42',
    },
    {
      pathname: '/project/proj_secret_42/settings/integrations/posthog',
      template: '/project/:projectId/settings/integrations/:settingSubType',
      secret: 'posthog',
    },
    {
      pathname: '/project/proj_secret_42/settings/unknown-secret-section',
      template: '/project/:projectId/settings/:settingType',
      secret: 'unknown-secret-section',
    },
    {
      pathname: '/project/proj_secret_42/settings/constructor',
      template: '/project/:projectId/settings/:settingType',
      secret: 'constructor',
    },
    {
      pathname: '/project/proj_secret_42/settings/toString',
      template: '/project/:projectId/settings/:settingType',
      secret: 'toString',
    },
    {
      pathname: '/project/proj_secret_42/settings/__proto__',
      template: '/project/:projectId/settings/:settingType',
      secret: '__proto__',
    },
    {
      pathname: '/project/proj_secret_42/settings/theme/theme_secret_7',
      template: '/project/:projectId/settings/theme/:themeId',
      secret: 'theme_secret_7',
    },
    {
      pathname: '/integrations/hubspot/install',
      template: '/integrations/:provider/install',
      secret: 'hubspot',
    },
  ])('redacts $pathname to $template', ({ pathname, template, secret }) => {
    const matched = matchDashboardPage(config, pathname, isKnownSettingsSection);
    expect(matched?.template).toBe(template);
    expect(matched?.template).not.toContain(secret);
  });

  it('expands every known ContentTypeName and SettingsSection key', () => {
    for (const contentType of Object.values(ContentTypeName)) {
      expect(matchDashboardPage(config, `/env/e1/${contentType}`, isKnownSettingsSection)).toEqual({
        template: `/env/:envId/${contentType}`,
        dedupKey: `/env/e1/${contentType}`,
      });
    }
    for (const section of SETTINGS_SECTIONS) {
      expect(
        matchDashboardPage(config, `/project/p1/settings/${section.key}`, isKnownSettingsSection),
      ).toEqual({
        template: `/project/:projectId/settings/${section.key}`,
        dedupKey: `/project/p1/settings/${section.key}`,
      });
    }
  });

  it('ignores Object.prototype keys in findSettingsSection', () => {
    expect(findSettingsSection('constructor')).toBeUndefined();
    expect(findSettingsSection('toString')).toBeUndefined();
    expect(findSettingsSection('__proto__')).toBeUndefined();
  });

  it('skips index and wildcard catch-all routes', () => {
    expect(matchDashboardPage(config, '/', isKnownSettingsSection)).toBeUndefined();
    expect(matchDashboardPage(config, '/does/not/exist', isKnownSettingsSection)).toBeUndefined();
  });

  it('normalizes builder wildcard tails into one dedupKey per content while keeping distinct detail IDs separate', () => {
    const step1 = matchDashboardPage(
      config,
      '/env/e1/flows/c1/builder/step-1',
      isKnownSettingsSection,
    );
    const step2 = matchDashboardPage(
      config,
      '/env/e1/flows/c1/builder/step-2',
      isKnownSettingsSection,
    );
    const bare = matchDashboardPage(config, '/env/e1/flows/c1/builder', isKnownSettingsSection);
    const otherContent = matchDashboardPage(
      config,
      '/env/e1/flows/c2/builder/step-1',
      isKnownSettingsSection,
    );
    expect(step1?.dedupKey).toBe('/env/e1/flows/c1/builder');
    expect(step2?.dedupKey).toBe(step1?.dedupKey);
    expect(bare?.dedupKey).toBe(step1?.dedupKey);
    expect(otherContent?.dedupKey).toBe('/env/e1/flows/c2/builder');

    const user1 = matchDashboardPage(config, '/env/e1/user/u1', isKnownSettingsSection);
    const user2 = matchDashboardPage(config, '/env/e1/user/u2', isKnownSettingsSection);
    expect(user1?.template).toBe('/env/:envId/user/:userId');
    expect(user2?.template).toBe('/env/:envId/user/:userId');
    expect(user1?.dedupKey).not.toBe(user2?.dedupKey);
  });
});

describe('route guard and pageview tracking behavior', () => {
  it('skips /auth/signin when already logged in and only records the post-redirect destination', () => {
    const track = createDashboardPageTracker();
    const calls = [
      track(config, baseState({ pathname: '/auth/signin' }), isKnownSettingsSection),
      track(config, baseState({ pathname: '/' }), isKnownSettingsSection),
      track(config, baseState({ pathname: '/env/e1/flows' }), isKnownSettingsSection),
    ].filter((call) => call?.path);

    expect(calls).toEqual([
      { path: '/env/:envId/flows', userId: 'user-1', projectId: 'project-1' },
    ]);
  });

  it('skips protected routes when no active project exists and only records /select-project', () => {
    const track = createDashboardPageTracker();
    const calls = [
      track(
        config,
        baseState({ pathname: '/env/e1/flows', projectId: undefined, projectsKnown: true }),
        isKnownSettingsSection,
      ),
      track(
        config,
        baseState({ pathname: '/select-project', projectId: undefined, projectsKnown: true }),
        isKnownSettingsSection,
      ),
    ].filter((call) => call?.path);

    expect(calls).toEqual([{ path: '/select-project', userId: 'user-1', projectId: undefined }]);
  });

  it('skips /select-project when an active project exists or the project list is unavailable', () => {
    const track = createDashboardPageTracker();
    const withActiveProject = track(
      config,
      baseState({ pathname: '/select-project', projectId: 'project-1', projectsKnown: true }),
      isKnownSettingsSection,
    );
    const projectsFailed = track(
      config,
      baseState({ pathname: '/select-project', projectId: undefined, projectsKnown: false }),
      isKnownSettingsSection,
    );
    expect(withActiveProject?.path).toBeUndefined();
    expect(projectsFailed?.path).toBeUndefined();
  });

  it('skips protected routes when 2FA enrollment is required and only records /auth/2fa/setup', () => {
    const track = createDashboardPageTracker();
    const state2fa = {
      twoFactorEnabled: false,
      globalConfig: { needsSystemAdminSetup: false, require2FA: true },
    };
    const calls = [
      track(config, baseState({ ...state2fa, pathname: '/env/e1/flows' }), isKnownSettingsSection),
      track(
        config,
        baseState({ ...state2fa, pathname: '/auth/2fa/setup' }),
        isKnownSettingsSection,
      ),
    ].filter((call) => call?.path);

    expect(calls).toEqual([{ path: '/auth/2fa/setup', userId: 'user-1', projectId: 'project-1' }]);
  });

  it('waits while globalConfigLoading is true before recording guarded routes', () => {
    const track = createDashboardPageTracker();
    const whileLoading = track(
      config,
      baseState({ pathname: '/env/e1/flows', globalConfigLoading: true }),
      isKnownSettingsSection,
    );
    const afterLoaded = track(
      config,
      baseState({ pathname: '/env/e1/flows', globalConfigLoading: false }),
      isKnownSettingsSection,
    );
    expect(whileLoading?.path).toBeUndefined();
    expect(afterLoaded).toEqual({
      path: '/env/:envId/flows',
      userId: 'user-1',
      projectId: 'project-1',
    });
  });

  it('skips /auth/signin when setup-admin is required and only records /auth/setup-admin', () => {
    const track = createDashboardPageTracker();
    const setupState = {
      userId: undefined,
      projectId: undefined,
      projectsKnown: false,
      globalConfig: { needsSystemAdminSetup: true, require2FA: false },
    };
    const calls = [
      track(config, baseState({ ...setupState, pathname: '/auth/signin' }), isKnownSettingsSection),
      track(
        config,
        baseState({ ...setupState, pathname: '/auth/setup-admin' }),
        isKnownSettingsSection,
      ),
    ].filter((call) => call?.path);

    expect(calls).toEqual([{ path: '/auth/setup-admin', userId: undefined, projectId: undefined }]);
  });

  it('deduplicates builder step transitions and Strict Mode repeats, while counting distinct detail pages', () => {
    const track = createDashboardPageTracker();
    const pageviews = [
      // Builder: 3 step transitions on the same content -> 1 pageview
      track(config, baseState({ pathname: '/env/e1/flows/c1/builder/s1' }), isKnownSettingsSection),
      track(config, baseState({ pathname: '/env/e1/flows/c1/builder/s1' }), isKnownSettingsSection),
      track(config, baseState({ pathname: '/env/e1/flows/c1/builder/s2' }), isKnownSettingsSection),
      track(config, baseState({ pathname: '/env/e1/flows/c1/builder' }), isKnownSettingsSection),
      // Switching to a second content in the builder -> 1 new pageview
      track(config, baseState({ pathname: '/env/e1/flows/c2/builder/s1' }), isKnownSettingsSection),
      // Distinct user detail pages -> 2 pageviews (not falsely collapsed by template)
      track(config, baseState({ pathname: '/env/e1/user/u1' }), isKnownSettingsSection),
      track(config, baseState({ pathname: '/env/e1/user/u2' }), isKnownSettingsSection),
    ].filter((call) => call?.path);

    expect(pageviews.map((c) => c?.path)).toEqual([
      '/env/:envId/flows/:contentId/builder/*',
      '/env/:envId/flows/:contentId/builder/*',
      '/env/:envId/user/:userId',
      '/env/:envId/user/:userId',
    ]);
  });

  it('clears identity without a second pageview when password reset signs the member out', () => {
    const track = createDashboardPageTracker();
    const state = baseState({ pathname: '/auth/password-reset/RESET_TOKEN_SECRET' });
    const guest = { ...state, userId: undefined, projectId: undefined };
    expect(track(config, state, isKnownSettingsSection)?.path).toBe('/auth/password-reset/:code');
    expect(track(config, guest, isKnownSettingsSection)).toEqual({
      path: undefined,
      userId: undefined,
      projectId: undefined,
    });
    expect(track(config, guest, isKnownSettingsSection)).toBeUndefined();
    expect(
      track(config, { ...guest, pathname: '/auth/signin' }, isKnownSettingsSection)?.path,
    ).toBe('/auth/signin');
  });

  it('syncs member and project changes without counting another visit to the same page', () => {
    const track = createDashboardPageTracker();
    const state = baseState();
    const newMember = { ...state, userId: 'user-2' };
    const newProject = { ...newMember, projectId: 'project-2' };
    expect(track(config, state, isKnownSettingsSection)?.path).toBe('/env/:envId/flows');
    expect(track(config, newMember, isKnownSettingsSection)).toEqual({
      path: undefined,
      userId: 'user-2',
      projectId: 'project-1',
    });
    expect(track(config, newProject, isKnownSettingsSection)).toEqual({
      path: undefined,
      userId: 'user-2',
      projectId: 'project-2',
    });
    expect(
      track(config, { ...newProject, pathname: '/env/env-2/flows' }, isKnownSettingsSection),
    ).toEqual({ path: '/env/:envId/flows', userId: 'user-2', projectId: 'project-2' });
  });

  it('still syncs identity clear when a signed-in user loses session on a guarded route', () => {
    const track = createDashboardPageTracker();
    expect(track(config, baseState({ pathname: '/env/e1/flows' }), isKnownSettingsSection)).toEqual(
      {
        path: '/env/:envId/flows',
        userId: 'user-1',
        projectId: 'project-1',
      },
    );

    // Session drops before redirect to /auth/signin completes
    expect(
      track(
        config,
        baseState({
          pathname: '/env/e1/flows',
          userId: undefined,
          projectId: undefined,
          projectsKnown: false,
        }),
        isKnownSettingsSection,
      ),
    ).toEqual({
      path: undefined,
      userId: undefined,
      projectId: undefined,
    });

    expect(
      track(
        config,
        baseState({
          pathname: '/auth/signin',
          userId: undefined,
          projectId: undefined,
          projectsKnown: false,
        }),
        isKnownSettingsSection,
      ),
    ).toEqual({
      path: '/auth/signin',
      userId: undefined,
      projectId: undefined,
    });
  });

  it('restores identity when returning to a deduplicated page after an identity change', () => {
    const track = createDashboardPageTracker();
    // User A visits Flows
    expect(
      track(
        config,
        baseState({ pathname: '/env/e1/flows', userId: 'user-a', projectId: 'proj-a' }),
        isKnownSettingsSection,
      ),
    ).toEqual({
      path: '/env/:envId/flows',
      userId: 'user-a',
      projectId: 'proj-a',
    });

    // Switches to User B while project list is unavailable -> skips pageview, syncs identity to B
    expect(
      track(
        config,
        baseState({
          pathname: '/env/e1/flows',
          userId: 'user-b',
          projectId: undefined,
          projectsKnown: false,
        }),
        isKnownSettingsSection,
      ),
    ).toEqual({
      path: undefined,
      userId: 'user-b',
      projectId: undefined,
    });

    // Returns to User A on the same Flows page -> skips duplicate pageview, restores identity to A
    expect(
      track(
        config,
        baseState({ pathname: '/env/e1/flows', userId: 'user-a', projectId: 'proj-a' }),
        isKnownSettingsSection,
      ),
    ).toEqual({
      path: undefined,
      userId: 'user-a',
      projectId: 'proj-a',
    });

    // Repeated call with same page and identity is a no-op
    expect(
      track(
        config,
        baseState({ pathname: '/env/e1/flows', userId: 'user-a', projectId: 'proj-a' }),
        isKnownSettingsSection,
      ),
    ).toBeUndefined();
  });

  it('evaluates AuthGuard redirect destinations consistently', () => {
    expect(
      evaluateAuthGuard({
        mode: 'user',
        pathname: '/env/e1/flows',
        search: '?tab=active',
        isLoggedIn: false,
        globalConfigLoading: false,
      }),
    ).toEqual({
      status: 'redirect',
      to: '/auth/signin?next=%2Fenv%2Fe1%2Fflows%3Ftab%3Dactive',
    });
  });
});
