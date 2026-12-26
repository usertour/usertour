import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppContext } from '@/contexts/app-context';
import { FullPageSpinner } from './full-page-spinner';
import { evaluateAuthGuard, type GuardMode } from './page-tracking';

interface AuthGuardProps {
  mode: GuardMode;
}

// Single state machine for the three auth surface modes.
//   - 'setup':  only reachable when the instance needs a system admin (and no one is logged in)
//   - 'guest':  the public log-in / sign-up / 2FA / invite surface
//   - 'user':   all logged-in pages (admin shells)
//
// Setup-admin enforcement takes precedence — if the instance still needs
// initialisation, every other route is redirected there.
export const AuthGuard = ({ mode }: AuthGuardProps) => {
  const { userInfo, globalConfig, globalConfigLoading } = useAppContext();
  const location = useLocation();

  const decision = evaluateAuthGuard({
    mode,
    pathname: location.pathname,
    search: location.search,
    isLoggedIn: !!userInfo,
    twoFactorEnabled: userInfo?.twoFactorEnabled,
    globalConfig,
    globalConfigLoading,
  });

  if (decision.status === 'loading') {
    return <FullPageSpinner />;
  }

  if (decision.status === 'redirect') {
    return <Navigate to={decision.to} replace />;
  }

  return <Outlet />;
};

AuthGuard.displayName = 'AuthGuard';
