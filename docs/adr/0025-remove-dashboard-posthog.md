# 0025: Remove PostHog from the management dashboard

- **Date:** 2026-12-25
- **Status:** Accepted (supersedes the PostHog reporting decision in [0021](0021-typed-documents-and-one-query-layer.md#4-the-error-link-classifies-and-reports-it-does-not-announce) §4)

## Context

The dashboard initialized the PostHog browser SDK before sign-in. After sign-in it associated events with the member's ID, email address and active project. The same SDK received browser exceptions, React component stacks and unexpected GraphQL errors. We want to stop sending this data to PostHog across Cloud and self-hosted deployments.

## Decision

Remove the browser SDK, its configuration and its reporting hooks from the shared dashboard. The Apollo error link continues to handle expired sessions, changes of account, stale builds and network failures. The query layer and mutation callers continue to present errors. React error boundaries still offer recovery.

The customer-configured [PostHog integration](0011-integrations.md) runs on the server and forwards project events to the customer's destination. It remains available. This change also leaves the dashboard's Usertour SDK and the marketing site untouched.

## Consequences

The dashboard loses centralized browser crash reports, session replay and product analytics from PostHog. Server logs cannot capture failures confined to the browser.

Operators can remove `POSTHOG_KEY`, `POSTHOG_HOST`, `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` from dashboard deployments. Reload open tabs to replace the old bundle. The new bundle ignores old settings. It does not delete historical events or clear the browser's storage. Any cleanup must target the former dashboard project only, because other sites can share the parent cookie domain.

## Alternatives Considered

- Keeping an SDK for self-hosted deployments would require separate initialization and error reporting paths for an optional feature with no confirmed demand.
- Keeping only exception reporting would still send diagnostic data to an external service and require filtering the payload.

## Triggers to Revisit

Revisit browser diagnostics if support reports and server logs leave recurring client failures undiagnosed. Review the fields, destination and retention of any proposed reporting mechanism before enabling it.
