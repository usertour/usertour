import { posthogHost, posthogKey } from '@/utils/env';
import type { createClient } from './client';
import type { TelemetryPolicy } from './privacy';

type Client = ReturnType<typeof createClient>;
// Both deployments use the same defaults when a project key is configured.
const policy: TelemetryPolicy = { analytics: true, diagnostics: true };
let client: Promise<Client | undefined> | undefined;

function isPrivacyOptOut(): boolean {
  if (typeof navigator === 'undefined') return false;
  const dntSignals = [
    navigator.doNotTrack,
    (navigator as Navigator & { msDoNotTrack?: string }).msDoNotTrack,
    typeof window !== 'undefined'
      ? (window as Window & { doNotTrack?: string }).doNotTrack
      : undefined,
  ];
  if (dntSignals.some((value) => value === '1' || value === 'yes')) {
    return true;
  }
  return Boolean(
    'globalPrivacyControl' in navigator &&
      (navigator as Navigator & { globalPrivacyControl?: unknown }).globalPrivacyControl,
  );
}

export function initDashboardTelemetry() {
  const key = posthogKey?.trim();
  if (!key || client || (!policy.analytics && !policy.diagnostics)) return;
  if (isPrivacyOptOut()) {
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
