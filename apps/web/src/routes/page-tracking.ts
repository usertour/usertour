import { matchRoutes, type RouteObject } from 'react-router-dom';
import { ContentTypeName } from '@usertour/types';

export type GuardMode = 'guest' | 'user' | 'setup';

export type GuardDecision =
  | { status: 'loading' }
  | { status: 'allow' }
  | { status: 'redirect'; to: string };

export interface AuthGuardInput {
  mode: GuardMode;
  pathname: string;
  search?: string;
  isLoggedIn: boolean;
  twoFactorEnabled?: boolean | null;
  globalConfig?: {
    needsSystemAdminSetup?: boolean | null;
    require2FA?: boolean | null;
  };
  globalConfigLoading: boolean;
}

export interface RouteTrackingHandle {
  guard?: GuardMode;
  requiresProject?: boolean;
  requiresNoActiveProject?: boolean;
}

export interface DashboardRouteState {
  pathname: string;
  userId?: string;
  twoFactorEnabled?: boolean | null;
  projectId?: string;
  projectsKnown: boolean;
  globalConfig?: {
    needsSystemAdminSetup?: boolean | null;
    require2FA?: boolean | null;
  };
  globalConfigLoading: boolean;
}

export interface MatchedDashboardPage {
  /** Sanitized route template sent to PostHog (never includes raw IDs or wildcard tails). */
  template: string;
  /** Local-only deduplication key (strips builder wildcard tails, keeps distinct resource IDs). */
  dedupKey: string;
}

export interface PageTrackCall {
  path: string | undefined;
  userId: string | undefined;
  projectId: string | undefined;
}

const contentTypes = new Set<string>(Object.values(ContentTypeName));

// Single state machine shared by AuthGuard (rendering redirects/spinners) and
// DashboardRoute (skipping pageviews while guarded routes are loading or redirecting).
export function evaluateAuthGuard(input: AuthGuardInput): GuardDecision {
  if (input.globalConfigLoading) {
    return { status: 'loading' };
  }

  const needsSetup = input.globalConfig?.needsSystemAdminSetup === true;
  const requires2faEnrollment =
    !!input.globalConfig?.require2FA && input.isLoggedIn && !input.twoFactorEnabled;

  if (needsSetup && input.mode !== 'setup' && !input.isLoggedIn) {
    return { status: 'redirect', to: '/auth/setup-admin' };
  }

  if (!needsSetup && input.mode === 'setup') {
    return { status: 'redirect', to: input.isLoggedIn ? '/' : '/auth/signin' };
  }

  if (input.mode === 'setup' && input.isLoggedIn) {
    return { status: 'redirect', to: '/' };
  }

  if (input.mode === 'user') {
    if (!input.isLoggedIn) {
      const next = input.pathname + (input.search ?? '');
      return { status: 'redirect', to: `/auth/signin?next=${encodeURIComponent(next)}` };
    }
    if (requires2faEnrollment && input.pathname !== '/auth/2fa/setup') {
      return { status: 'redirect', to: '/auth/2fa/setup' };
    }
  }

  if (input.mode === 'guest' && input.isLoggedIn) {
    return { status: 'redirect', to: '/' };
  }

  return { status: 'allow' };
}

// Only route templates and known product sections may leave the browser.
// IDs, wildcard tails, invite codes and unknown parameters stay local.
export function matchDashboardPage(
  routes: RouteObject[],
  pathname: string,
  isKnownSettingsSection: (key: string | undefined) => boolean,
): MatchedDashboardPage | undefined {
  const match = matchRoutes(routes, { pathname })?.pop();
  const path = match?.route.path;
  if (!match || !path || path === '*') return undefined;

  const { contentType, settingType } = match.params;
  const template = path
    .replace(
      ':contentType',
      contentType && contentTypes.has(contentType) ? contentType : ':contentType',
    )
    .replace(
      ':settingType',
      settingType && isKnownSettingsSection(settingType) ? settingType : ':settingType',
    );

  // React Router's pathnameBase strips the `/*` splat tail (e.g. builder step
  // segments) while keeping concrete IDs for non-wildcard routes (e.g. distinct
  // user/content detail pages), so switching steps inside one builder session
  // counts once without collapsing distinct detail views.
  const dedupKey = path.endsWith('/*') ? match.pathnameBase : match.pathname;
  return { template, dedupKey };
}

export function resolveDashboardPage(
  routes: RouteObject[],
  state: DashboardRouteState,
  isKnownSettingsSection: (key: string | undefined) => boolean,
): MatchedDashboardPage | undefined {
  const matches = matchRoutes(routes, { pathname: state.pathname });
  if (!matches?.length) return undefined;

  const isLoggedIn = Boolean(state.userId);
  for (const matched of matches) {
    const handle = matched.route.handle as RouteTrackingHandle | undefined;
    if (!handle) continue;

    if (handle.guard) {
      const decision = evaluateAuthGuard({
        mode: handle.guard,
        pathname: state.pathname,
        isLoggedIn,
        twoFactorEnabled: state.twoFactorEnabled,
        globalConfig: state.globalConfig,
        globalConfigLoading: state.globalConfigLoading,
      });
      if (decision.status !== 'allow') {
        return undefined;
      }
    }

    if (handle.requiresProject && !state.projectId) {
      return undefined;
    }

    if (handle.requiresNoActiveProject && (!state.projectsKnown || Boolean(state.projectId))) {
      return undefined;
    }
  }

  return matchDashboardPage(routes, state.pathname, isKnownSettingsSection);
}

export function createDashboardPageTracker() {
  let lastPageKey: string | undefined;
  let lastIdentityKey: string | undefined;

  return function nextTrackCall(
    routes: RouteObject[],
    state: DashboardRouteState,
    isKnownSettingsSection: (key: string | undefined) => boolean,
  ): PageTrackCall | undefined {
    const page = resolveDashboardPage(routes, state, isKnownSettingsSection);
    const identityKey = JSON.stringify([state.userId ?? null, state.projectId ?? null]);

    if (page) {
      const pageKey = JSON.stringify([
        page.dedupKey,
        state.userId ?? null,
        state.projectId ?? null,
      ]);
      if (lastPageKey !== pageKey) {
        lastPageKey = pageKey;
        lastIdentityKey = identityKey;
        return { path: page.template, userId: state.userId, projectId: state.projectId };
      }
    }

    // Even when skipping a pageview (loading, redirect, index, 404, or a
    // deduplicated page after an identity change), keep identity and project
    // group in sync so sign-outs or account switches always take effect.
    if (lastIdentityKey === identityKey) {
      return undefined;
    }
    lastIdentityKey = identityKey;
    return { path: undefined, userId: state.userId, projectId: state.projectId };
  };
}
