import { useEffect, useRef } from 'react';
import { matchRoutes, Outlet, useLocation } from 'react-router-dom';
import { ContentTypeName } from '@usertour/types';
import { useAppContext } from '@/contexts/app-context';
import { findSettingsSection } from '@/pages/settings/registry';
import { trackDashboardPage } from '@/telemetry';
import config from './config';

const contentTypes = new Set<string>(Object.values(ContentTypeName));

// Only route templates and known product sections may leave the browser.
// IDs, wildcard tails, invite codes and unknown parameters stay local.
function pageTemplate(pathname: string) {
  const match = matchRoutes(config, { pathname })?.pop();
  const path = match?.route.path;
  if (!match || !path || path === '*') return undefined;
  const { contentType, settingType } = match.params;
  return path
    .replace(
      ':contentType',
      contentType && contentTypes.has(contentType) ? contentType : ':contentType',
    )
    .replace(':settingType', findSettingsSection(settingType)?.key ?? ':settingType');
}

export function DashboardRoute() {
  const { pathname } = useLocation();
  const { userInfo, project } = useAppContext();
  const userId = userInfo?.id;
  const projectId = project?.id;
  const lastPage = useRef<string>();

  useEffect(() => {
    // Ignore query/hash updates and Strict Mode's repeated mount effect.
    const key = JSON.stringify([pathname, userId, projectId]);
    if (lastPage.current === key) return;
    lastPage.current = key;
    const path = userId || pathname.startsWith('/auth/') ? pageTemplate(pathname) : undefined;
    trackDashboardPage(path, userId, projectId);
  }, [pathname, userId, projectId]);

  return <Outlet />;
}
