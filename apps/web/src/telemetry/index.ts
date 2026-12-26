import { posthogHost, posthogKey } from '@/utils/env';
import type { createClient } from './client';
import type { TelemetryPolicy } from './privacy';

type Client = ReturnType<typeof createClient>;
// Both deployments use the same defaults when a project key is configured.
const policy: TelemetryPolicy = { analytics: true, diagnostics: true };
let client: Promise<Client | undefined> | undefined;

export function initDashboardTelemetry() {
  const key = posthogKey?.trim();
  if (!key || client || (!policy.analytics && !policy.diagnostics)) return;
  if (
    navigator.doNotTrack === '1' ||
    ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl)
  ) {
    return;
  }

  client = import('./client')
    .then(({ createClient }) => createClient(key, posthogHost?.trim(), policy))
    .catch(() => undefined);
}

// Never feed an SDK failure back into its own unhandled rejection observer.
function withClient(send: (sdk: Client) => void) {
  void client?.then((sdk) => sdk && send(sdk)).catch(() => undefined);
}

export function trackDashboardPage(...args: Parameters<Client['page']>) {
  withClient((sdk) => sdk.page(...args));
}

export function reportDashboardError(...args: Parameters<Client['report']>) {
  withClient((sdk) => sdk.report(...args));
}

export function resetDashboardIdentity() {
  withClient((sdk) => sdk.reset());
}
