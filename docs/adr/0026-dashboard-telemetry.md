# 0026: Limit dashboard analytics and exception reporting

- **Date:** 2026-12-26
- **Status:** Proposed

## Context

Dashboard page views help us understand usage across projects. Browser errors provide evidence of failures that server logs miss. The dashboard previously supplied member email addresses to PostHog and relied on SDK defaults for much of its collection. Authentication URLs, exception messages and component stacks can contain sensitive data.

## Decision

Cloud and self-hosted dashboards use the same configuration. A project key enables both analytics and diagnostics by default. The dashboard checks `VITE_POSTHOG_KEY` at build time and falls back to `POSTHOG_KEY` at runtime. The corresponding host options are `VITE_POSTHOG_HOST` and `POSTHOG_HOST`. Skip loading PostHog when the key is empty or the browser signals Do Not Track or Global Privacy Control.

The policy in `apps/web/src/telemetry/index.ts` controls the two purposes independently. The client keeps state in memory. The dashboard disables replay, heatmaps, automatic interaction capture and remote configuration. The outbound filter permits only the following events and rebuilds their properties from an allowlist.

- Page views use route templates and known section names. Changes to the member or active project update attribution without recording another page view on the same page. Clear identity on sign-out or account change while preserving any explicit PostHog opt-out.
- Allow PostHog to infer approximate location for regional usage analysis and error diagnosis on page views, identity and group events, and exceptions only when the event's distinct ID matches the signed-in member. Anonymous events and events with a mismatched identity skip GeoIP. The dashboard sends no explicit IP or location properties.
- Exceptions retain the error type, browser and OS, and locations in the dashboard's own scripts. For unexpected GraphQL failures, retain the operation name, allowlisted failure code and a derived grouping fingerprint. Keep the error classification and recovery behavior in [0021](0021-typed-documents-and-one-query-layer.md).

The marketing site, the dashboard's own Usertour SDK and the [customer-configured PostHog integration](0011-integrations.md) have separate data flows.

## Consequences

Reloading resets anonymous sessions. Signed-in activity remains linkable by member ID. Reports lose raw error messages and detailed navigation parameters. The change leaves historical data and earlier SDK storage untouched.

PostHog can derive location fields including city as well as country before discarding the request IP. Cloud enables **Discard client IP data** in the dashboard's PostHog project. Self-hosted operators control IP retention and GeoIP enrichment in their own projects.

The dashboard does not ask for consent or apply region-specific rules. Review the deployment's privacy disclosures, permissions and retention before enabling collection. A deployment can omit the key to disable both purposes.

## Alternatives Considered

Removing PostHog would also remove the usage reports and browser diagnostics. Keeping the previous SDK defaults would allow collection to change outside code review.

## Triggers to Revisit

Review the policy when collection requirements change, when the SDK changes its payload format, or when the retained diagnostic fields prove insufficient to investigate failures.
