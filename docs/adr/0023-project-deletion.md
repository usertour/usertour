# 0023: Project deletion — soft delete now, purge after a grace period

- **Date:** 2026-12-12
- **Status:** Accepted — §6 purge amended by [0024](0024-project-file-storage.md) (the purge also deletes the project's uploaded files, which may stay in CDN caches up to a day longer); everything else stands

## Context

Until now a project could not be deleted. An owner who created a project by mistake, or who stopped using one, had to ask us, and we removed it by hand. Everything else in the product already scopes to a project, so a project is the largest unit a customer owns: its environments, content, themes, attributes, events, segments, localizations, end users and companies, analytics, webhooks, integrations, API key links, OAuth grants, SSO configuration, invites, audit log and its Stripe subscription.

Three properties make a project different from anything deleted before:

- **It is reached from everywhere.** The web app, the SDK socket, the v1/v2 REST APIs, MCP, OAuth apps, webhook deliveries, CRM sync and its schedulers all resolve a project or one of its environments on their own.
- **Its data can be large.** Analytics alone can be millions of rows; one transaction cannot remove it.
- **It is tied to money.** A project can carry a Stripe subscription that renews, one already set to cancel, or a checkout page still open.

ADR 0016 covers soft delete of referenced definitions (themes, attributes, segments, events): the row stays forever, can be restored, and uses the existing `deleted Boolean` flag. A project needs the opposite on two counts: it must not be restorable piecemeal, and its data must eventually go.

## Decision

### 1. Only the Owner deletes, from Settings → Project

A new capability `project:delete` is in `OWNER_ONLY`; Admins have `project:manage` but not this. The **Danger zone** at the bottom of Settings → Project opens a dialog that lists the environments to be deleted, then asks for confirmation (§5).

### 2. Two phases: soft delete now, purge later

`deleteProject` runs one transaction that:

- stamps the row (`deletedAt`, `deletedByUserId`, `purgeAfter = now + grace`), guarded on `deletedAt IS NULL` so concurrent deletes stamp it once;
- frees the instance-license seat (`usesInstanceLicense = false`);
- cancels pending invites, revokes the project's OAuth grants and deactivates the tokens they issued, drops pending authorization codes;
- moves every member whose active project it was to their most recent other live project.

After commit it emits `PROJECT_DELETED` and sends the notification email (§7). Nothing else is deleted at this point.

`ProjectPurgeService` hard-deletes the data later (§6). The row stays in between, still holding memberships, so the purge and the email know who and what belonged to the project.

### 3. Every entry point stops resolving a deleted project at once

Each place that resolves a project or environment adds `project: { deletedAt: null }` (or checks `deletedAt`): the web permission path and project list, the SDK socket handshake, the OpenAPI guard (v1 access tokens and v2 / MCP API keys), OAuth, SSO and login, team and invite flows, webhook and integration processors, CRM sync schedulers and inbound webhooks, admin pages, and API key management. There is no global Prisma filter; see Alternatives.

`PROJECT_DELETED` covers what a filter can't:

- the WebSocket gateway disconnects the environments' live SDK sockets on every node instead of waiting for their next reconnect;
- the subscription module expires open checkout pages and ends the subscription (§4).

### 4. Billing: a renewing subscription blocks; a cancelling one is ended now

- **Renewing** (`active` / `trialing` / `past_due` without `cancelAt`): the delete is refused. The dialog shows **Can't delete project** with a link to billing. The owner cancels in the Stripe portal first; we do not cancel on their behalf.
- **Already set to cancel** (`cancelAt`): the delete is allowed. The subscription is ended at Stripe right away, without proration or refund. The dialog says so.
- **Open checkout pages** for the project are expired, so nobody can pay on them afterwards. A payment that still lands on a deleted project (a page missed by the expiry) is ended by the `checkout.session.completed` handler by its own subscription ID.
- The Stripe calls are asynchronous and never fail the delete. The hourly subscription sweep retries any deleted project that still has a `subscriptionId`, and **the purge skips a project until its `subscriptionId` is cleared**, so billing state is never erased while it may still charge.

### 5. Confirmation: an emailed code, or the project name without email

With email configured, the dialog sends a 6-digit code to the owner. The code is stored hashed in Redis per project and user, expires after 15 minutes, is single use, allows 5 attempts, and can be resent after 60 seconds. A code that fails to send is discarded so the owner can retry at once. The owner also ticks an "I understand" box.

A self-hosted instance without email gets the same dialog with "type the project name" instead of a code. The mode comes from `EmailService.isConfigured`, so it can't be chosen by the client.

### 6. Grace period and purge

- **Grace period:** `PROJECT_DELETION_GRACE_DAYS`, whole days 1–365, default 7. Anything else logs a warning and falls back to 7. It is written into `purgeAfter` at delete time, so changing it affects only later deletes.
- **Schedule:** a BullMQ repeatable job at minute 15 of every hour, one per cluster, at most 10 projects per run, oldest `purgeAfter` first.
- **Order and size:** foreign-key-safe order, leaves first; large tables (events, sessions, end users, companies and their segment links, answers, outbound messages, steps, versions, audit log) in id batches of 5,000. Not one transaction, but re-entrant: every step is a delete-where that is a no-op once done, and the project row goes last. A run that dies half-way is finished by the next.
- **External state:** CRM connections are torn down through `ENVIRONMENT_DELETING` before their rows go, as for a single environment delete.
- **Failure:** a project whose purge throws has `purgeAfter` pushed back one hour, behind the others that are due.
- **What stays:** Usertour user accounts (only memberships go), and the audit entry `resourceType = 'project', action = 'delete'`, as the lasting record of who deleted the project and when. Memberships, API key links and SSO configuration cascade with the project row.

The grace period is not an undo window (§8). It exists because:

- Stripe can still deliver events about the project for days (a checkout page lives up to 24 hours; failed webhooks are retried for up to 3 days), and the handlers need the rows to recognise a deleted project;
- in-flight jobs (webhook deliveries, CRM sync pages, queued events) drain against a project that refuses them, instead of failing on missing rows;
- if a delete turns out to be a mistake or an incident, an operator can still salvage the data by hand before it is gone.

### 7. Owner and Admins are emailed

After the delete commits, the requester and every Owner and Admin of the project get one email: which project, who deleted it, when, and the date the data will be erased. If a cancelling subscription was involved, it says the cancellation is being processed and there is no refund for the rest of the period. It never claims the subscription has already ended, since that happens asynchronously (§4). The email is not awaited and its failure is only logged. It is skipped without email configured, and nothing is sent at purge time.

### 8. No restore

There is no restore, for owners or system admins, and the UI, email and docs say "can't be restored". Restoring would have to undo things that are not ours to undo: cancelled invites, revoked OAuth grants, an ended Stripe subscription, and a license seat possibly taken by another project. It would also race the purge, which can leave a project half-erased after a failed run.

### 9. A switch for self-hosted instances

`PROJECT_DELETION_ENABLED=false` hides the Danger zone and refuses the delete API calls (checked per call). Projects deleted before the switch is turned off are still purged on schedule.

### 10. Deletion marker: `deletedAt`, not `deleted`

`Project` uses `deletedAt DateTime?` together with `deletedByUserId` and `purgeAfter`, not the `deleted Boolean` that ADR 0016 keeps for definitions.

- A project deletion is a lifecycle, not a state: deleted, then purged at a time. The timestamp is what audit, support ("when was it deleted?") and `purgeAfter` are read against.
- `Project` had no deletion column, so ADR 0016's main reason for the flag — not adding a second marker beside an existing one — does not apply.
- ADR 0016's soft delete is restorable and keeps the row forever; this one is neither.

**Rule for soft-delete markers from now on:**

- A table that already has `deleted` keeps using it. Never add a second marker to the same table.
- A soft delete that has a lifecycle (grace period, purge, a time that matters) uses `deletedAt`.
- A plain hide-and-restore soft delete follows ADR 0016 and uses `deleted`.
- Unifying all tables on one marker stays with ADR 0016's trigger (the cleanup of the dormant `deleted` columns). `Project` is then the reference shape, not an exception to undo.

## Consequences

- An owner can remove a project without contacting us, and the project disappears for everyone at once.
- Every new code path that resolves a project or environment must filter deleted projects itself. There is no safety net; a missed path leaks a deleted project until the purge. Review new entry points for it, as was needed for the admin and API key pages after the first release.
- Deleted data is still in the database for the grace period. Deletion is not immediate erasure; the docs state the 7-day default.
- A project with a renewing subscription needs two steps (cancel, then delete). This is deliberate.
- A cancelling subscription loses its remaining paid period without a refund, and the dialog and email say so.
- With a grace period shorter than about four days, a Stripe event delivered after the purge no longer finds the project or its checkout session. Such a payment is not ended automatically and is handled by a manual refund. The default of 7 days avoids this; the minimum stays at 1.
- Files the project uploaded to object storage are not removed by the purge yet.
- The purge depends on Redis and the BullMQ worker. If they are down, the soft delete still takes effect and the purge catches up later.

## Alternatives Considered

- **Hard delete synchronously in the request.** Too large for one transaction or one request, and it would leave nothing to stop Stripe events and in-flight jobs from hitting missing rows.
- **Hard delete in the background immediately, no grace period.** Same race with Stripe and in-flight jobs, and no chance to salvage a mistaken delete.
- **`deleted Boolean` like ADR 0016.** The purge still needs the deletion time, so the table would carry `deleted` and `deletedAt` — two markers, which ADR 0016 itself rejects.
- **Only `deletedAt`, with the purge time computed from it plus the configured grace period.** Simpler, but changing the configuration would move every pending purge, and a failed purge could not be pushed back. `purgeAfter` fixes the date at delete time.
- **A Prisma extension that filters deleted projects automatically.** Implicit, and it fights the reads that must see deleted projects: the purge, the subscription sweep, the checkout webhook and the email. Rejected for the same reasons as in ADR 0016.
- **Cancel a renewing subscription automatically on delete.** Removes a step, but turns a delete into a billing action the owner may not expect, with refund questions. Blocking gives the owner room to reconsider.
- **Let Admins delete.** Deletion is irreversible and ends billing; it stays with the one role accountable for the project.
- **Always confirm by typing the project name.** Weak against a hijacked session or an unattended browser. The emailed code proves control of the owner's mailbox; typing the name remains only where email is unavailable.
- **Restore by system admins during the grace period.** Planned at first and dropped; see §8.

## Triggers to Revisit

- Owners ask for undo → restore would need a purge-started marker so it cannot race a partial purge, plus a way to bring back invites, OAuth grants and the license seat. Write a new ADR.
- Deleted projects pile up, or one purge run regularly exceeds the hour → raise the per-run limit or move each project's purge into its own job.
- The dormant `deleted` columns on Version, BizUser, BizCompany and BizSession are cleaned up (ADR 0016's trigger) → unify the marker across tables, with `Project` as the reference.
- Object-storage cleanup is added to the purge → amend the purge section with what it removes.
- Compliance requires erasure sooner than the grace period → a shorter default, or a purge-now action for system admins.
