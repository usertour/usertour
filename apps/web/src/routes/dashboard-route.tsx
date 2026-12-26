import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useAppContext } from '@/contexts/app-context';
import { findSettingsSection } from '@/pages/settings/registry';
import { trackDashboardPage } from '@/telemetry';
import config from './config';
import { createDashboardPageTracker } from './page-tracking';

const isKnownSettingsSection = (key: string | undefined): boolean =>
  key !== undefined && findSettingsSection(key)?.key === key;

export function DashboardRoute() {
  const { pathname } = useLocation();
  const { userInfo, project, projects, globalConfig, globalConfigLoading } = useAppContext();
  const userId = userInfo?.id;
  const projectId = project?.id;
  const projectsKnown = projects !== undefined;
  const nextTrackCall = useRef<ReturnType<typeof createDashboardPageTracker>>();
  if (!nextTrackCall.current) {
    nextTrackCall.current = createDashboardPageTracker();
  }

  useEffect(() => {
    const call = nextTrackCall.current?.(
      config,
      {
        pathname,
        userId,
        twoFactorEnabled: userInfo?.twoFactorEnabled,
        projectId,
        projectsKnown,
        globalConfig,
        globalConfigLoading,
      },
      isKnownSettingsSection,
    );
    if (!call) return;
    trackDashboardPage(call.path, call.userId, call.projectId);
  }, [
    pathname,
    userId,
    userInfo?.twoFactorEnabled,
    projectId,
    projectsKnown,
    globalConfig,
    globalConfigLoading,
  ]);

  return <Outlet />;
}
