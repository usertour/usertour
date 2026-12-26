import { RouteObject } from 'react-router-dom';
import { AdminProvidersOutlet } from '@/pages/layouts/components/admin-layout';
import { AdminBuilderLayout } from '@/pages/layouts/admin-builder-layout';
import { AdminSettingsLayout } from '@/pages/layouts/admin-settings-layout';
import { AdminShell, AdminShellMuted } from '@/pages/layouts/admin-shell';
import { AuthLayout } from '@/pages/layouts/auth';
import { SystemAdminLayout } from '@/pages/admin/layout';
import { AuthGuard } from './auth-guard';
import { LandingRedirect } from './landing-redirect';
import { NotFound } from './not-found';

const lazyComponent =
  (loader: () => Promise<Record<string, unknown>>, exportName: string) => async () => {
    const mod = await loader();
    return { Component: mod[exportName] as React.ComponentType };
  };

const config: RouteObject[] = [
  // Setup admin — only when the instance still needs initialisation.
  {
    element: <AuthGuard mode="setup" />,
    handle: { guard: 'setup' },
    children: [
      {
        element: <AuthLayout />,
        children: [
          {
            path: '/auth/setup-admin',
            lazy: lazyComponent(() => import('@/pages/authentication/setup-admin'), 'SetupAdmin'),
          },
        ],
      },
    ],
  },

  // 2FA verify / setup is open to both the mid-login (no userInfo, has
  // challenge token) and the logged-in must-enrol case — so it sits
  // outside guest/user guards. AuthLayout still applies for the visuals.
  //
  // The invite page also sits outside the guards: submitting its form passes
  // the inviteCode through login/signup, which re-authenticates as the
  // invite email and runs joinProject server-side. Whatever session the
  // visitor already has (or doesn't) is irrelevant — re-auth replaces it.
  {
    element: <AuthLayout />,
    children: [
      {
        path: '/auth/2fa',
        lazy: lazyComponent(() => import('@/pages/authentication/two-factor'), 'TwoFactor'),
      },
      {
        path: '/auth/2fa/setup',
        lazy: lazyComponent(
          () => import('@/pages/authentication/two-factor-setup'),
          'TwoFactorSetup',
        ),
      },
      {
        path: '/auth/invite/:inviteCode',
        lazy: lazyComponent(() => import('@/pages/authentication/invite'), 'Invite'),
      },
      // Email-link landing for password reset. Whoever clicked the email
      // link (logged-in or not) needs to reach the form that consumes the
      // reset code — same session-agnostic reasoning as the invite link.
      {
        path: '/auth/password-reset/:code',
        lazy: lazyComponent(() => import('@/pages/authentication/password-reset'), 'PasswordReset'),
      },
      // Magic-link landing for signup confirmation. Carries a registration
      // code that's bound to a specific email; whoever clicks the link
      // needs to reach the form regardless of any pre-existing session.
      // Submitting overwrites cookies with the newly created account.
      {
        path: '/auth/registration/:registrationCode',
        lazy: lazyComponent(() => import('@/pages/authentication/registration'), 'Registration'),
      },
      // Per-project SSO entry. The URL an admin distributes / wires into their
      // IdP app. Session-agnostic: a logged-out employee starts SSO here; the
      // page lists the project's active providers and hands off to the server.
      {
        path: '/auth/sso/:projectId',
        lazy: lazyComponent(() => import('@/pages/authentication/sso'), 'SsoLogin'),
      },
    ],
  },

  // Public / guest surface. Reset-password is no longer a standalone route —
  // it's an in-place subview of /auth/signin (and of /auth/invite) so the
  // user never leaves the page they came in on.
  {
    element: <AuthGuard mode="guest" />,
    handle: { guard: 'guest' },
    children: [
      {
        element: <AuthLayout />,
        children: [
          {
            path: '/auth/signin',
            lazy: lazyComponent(() => import('@/pages/authentication/sign-in'), 'SignIn'),
          },
          {
            path: '/auth/signup',
            lazy: lazyComponent(() => import('@/pages/authentication/sign-up'), 'SignUp'),
          },
        ],
      },
    ],
  },

  // Logged-in surface. AdminProvidersOutlet holds Environment/Attribute/Subscription
  // providers across all child shells so they don't remount on nav.
  // /select-project lives ABOVE AdminProvidersOutlet because it serves
  // users who don't yet have an active project — entering the providers
  // outlet would just redirect right back here.
  {
    element: <AuthGuard mode="user" />,
    handle: { guard: 'user' },
    children: [
      {
        element: <AuthLayout />,
        children: [
          {
            path: '/select-project',
            handle: { requiresNoActiveProject: true },
            lazy: lazyComponent(() => import('@/pages/select-project'), 'SelectProject'),
          },
          {
            // OAuth consent screen (MCP connector authorization). User-guarded so
            // an unauthenticated arrival is sent to signin?next= and back.
            path: '/oauth-consent',
            lazy: lazyComponent(() => import('@/pages/oauth-consent'), 'OAuthConsent'),
          },
          {
            // Provider-initiated integration install (a marketplace "Install"
            // button): sign in, pick the environment, hand the state back to
            // the provider. Above the admin providers on purpose — it must
            // not depend on an active project.
            path: '/integrations/:provider/install',
            lazy: lazyComponent(() => import('@/pages/integration-install'), 'IntegrationInstall'),
          },
        ],
      },
      {
        // Post-signup connect-AI step: same auth-flow backdrop, wider card
        // (the client guide doesn't fit the default 480px column). NOT under
        // /auth/ — the Apollo error middleware treats that prefix as
        // sessionless (no token refresh, no redirects), and this is a
        // logged-in page that polls; the index.html forced-light boot script
        // recognizes /onboarding/ explicitly instead.
        element: <AuthLayout wide />,
        children: [
          {
            path: '/onboarding/connect-ai',
            lazy: lazyComponent(
              () => import('@/pages/onboarding/connect-ai'),
              'OnboardingConnectAi',
            ),
          },
        ],
      },
      {
        element: <AdminProvidersOutlet />,
        handle: { requiresProject: true },
        children: [
          { index: true, element: <LandingRedirect /> },

          {
            element: <AdminShell />,
            children: [
              {
                path: '/env/:envId/users',
                lazy: lazyComponent(() => import('@/pages/users'), 'UserList'),
              },
              {
                path: '/env/:envId/companies',
                lazy: lazyComponent(() => import('@/pages/companies'), 'CompanyList'),
              },
              {
                path: '/env/:envId/:contentType',
                lazy: lazyComponent(() => import('@/pages/contents'), 'ContentList'),
              },
              // Catch-all lives inside the user-mode auth tree so unknown URLs
              // inherit AuthGuard's redirects (setup-admin, signin?next=,
              // 2FA enrolment). Logged-in users see a 404 wrapped in the
              // admin shell instead of a bare fullscreen page.
              { path: '*', element: <NotFound /> },
            ],
          },

          {
            element: <AdminShellMuted />,
            children: [
              {
                path: '/env/:envId/:contentType/:contentId/:type',
                lazy: lazyComponent(() => import('@/pages/contents'), 'ContentDetail'),
              },
              {
                path: '/env/:envId/:contentType/:contentId/localization/:locateCode',
                lazy: lazyComponent(() => import('@/pages/contents'), 'ContentLocalization'),
              },
              {
                path: '/env/:envId/user/:userId',
                lazy: lazyComponent(() => import('@/pages/users'), 'UserDetail'),
              },
              {
                path: '/env/:envId/session/:sessionId',
                lazy: lazyComponent(
                  () => import('@/pages/users/user-session-detail'),
                  'SessionDetail',
                ),
              },
              {
                path: '/env/:envId/company/:companyId',
                lazy: lazyComponent(() => import('@/pages/companies'), 'CompanyDetail'),
              },
              {
                path: '/project/:projectId/settings/theme/:themeId',
                lazy: lazyComponent(() => import('@/pages/settings'), 'SettingsThemeDetail'),
              },
            ],
          },

          {
            element: <AdminBuilderLayout />,
            children: [
              {
                path: '/env/:envId/:contentType/:contentId/builder/*',
                lazy: lazyComponent(() => import('@/pages/contents'), 'ContentBuilder'),
              },
            ],
          },

          {
            element: <AdminSettingsLayout />,
            children: [
              {
                path: '/project/:projectId/settings/:settingType',
                lazy: lazyComponent(() => import('@/pages/settings'), 'SettingsDispatcher'),
              },
              {
                path: '/project/:projectId/settings/:settingType/:settingSubType',
                lazy: lazyComponent(
                  () => import('@/pages/settings/settings-detail-dispatcher'),
                  'SettingsDetailDispatcher',
                ),
              },
            ],
          },

          {
            element: <SystemAdminLayout />,
            children: [
              {
                path: '/admin/general',
                lazy: lazyComponent(() => import('@/pages/admin/general'), 'AdminGeneralPage'),
              },
              {
                path: '/admin/authentication',
                lazy: lazyComponent(
                  () => import('@/pages/admin/authentication'),
                  'AdminAuthenticationPage',
                ),
              },
              {
                path: '/admin/subscription',
                lazy: lazyComponent(() => import('@/pages/admin/settings'), 'AdminSettingsPage'),
              },
              {
                path: '/admin/users',
                lazy: lazyComponent(() => import('@/pages/admin/users'), 'AdminUsersPage'),
              },
              {
                path: '/admin/projects',
                lazy: lazyComponent(() => import('@/pages/admin/projects'), 'AdminProjectsPage'),
              },
            ],
          },
        ],
      },
    ],
  },
];

export default config;
