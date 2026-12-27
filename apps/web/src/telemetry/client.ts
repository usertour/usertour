// Bundle the exception observer locally. No remote scripts or project flags
// are needed for this dashboard.
import 'posthog-js/dist/exception-autocapture';
import posthog from 'posthog-js/dist/module.no-external';
import { filterEvent, type TelemetryPolicy } from './privacy';

export function createClient(key: string, host: string | undefined, policy: TelemetryPolicy) {
  let userId: string | undefined;
  let route: string | undefined;

  posthog.init(key, {
    // An empty host routes to the dashboard origin. Only undefined uses the SDK default.
    api_host: host,
    persistence: 'memory',
    cross_subdomain_cookie: false,
    person_profiles: 'identified_only',
    save_referrer: false,
    save_campaign_params: false,
    advanced_disable_flags: true,
    disable_external_dependency_loading: true,
    capture_pageview: false,
    capture_pageleave: false,
    disable_scroll_properties: true,
    autocapture: false,
    capture_dead_clicks: false,
    capture_performance: false,
    enable_heatmaps: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_conversations: true,
    disable_product_tours: true,
    disable_web_experiments: true,
    capture_exceptions: policy.diagnostics,
    before_send: (event) => filterEvent(event, policy, route, userId),
  });

  function reset() {
    if (userId) {
      // PostHog resets stored consent even when identity persistence is in memory.
      const optedOut = posthog.get_explicit_consent_status() === 'denied';
      try {
        posthog.reset(true);
      } finally {
        if (optedOut) posthog.opt_out_capturing();
      }
    }
    userId = undefined;
    route = undefined;
  }

  return {
    reset,
    page(path: string | undefined, memberId?: string, projectId?: string) {
      if (!policy.analytics) return;
      if (userId !== memberId) {
        reset();
        // identify() runs before_send synchronously for the new member.
        userId = memberId;
        if (memberId) {
          try {
            posthog.identify(memberId);
          } catch (error) {
            reset();
            throw error;
          }
        }
      }
      const company = memberId ? projectId : undefined;
      if (posthog.getGroups().company !== company) {
        if (company) posthog.group('company', company);
        else posthog.resetGroups();
      }
      route = path;
      if (route) posthog.capture('$pageview');
    },
    report(error: Error, details?: { operationName: string; graphqlCode?: string }) {
      if (policy.diagnostics) posthog.captureException(error, details);
    },
  };
}
