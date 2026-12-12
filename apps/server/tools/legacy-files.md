# Reviewing legacy uploads

Old direct uploads used `{uuid-v4}/{filename}`. A URL can be pasted into multiple installations. An operator must verify ownership before Usertour can attach a legacy object to an account or project. [ADR 0024](../../../docs/adr/0024-file-management.md#6-preserve-evidence-for-legacy-files) describes the lifecycle.

## Before the first run

1. Apply the schema migration. Run the commands below from `/app` in the server container. The image includes the compiled CLI at `apps/server/dist/cli/legacy-files.js`. Migration and server startup never launch it. For a local run, install workspace dependencies and run `pnpm build:server` from the repository root first.
2. Select one installation. Export its `DATABASE_URL` and server storage settings (`AWS_S3_DOMAIN`, `AWS_S3_BUCKET`, `AWS_S3_REGION`, `AWS_S3_ACCESS_KEY_ID`, `AWS_S3_SECRET_ACCESS_KEY`, and the endpoint and path-style options where applicable). Confirm that the public origin and base path map to that bucket. Preserve this configuration through purge. Historical origins and other installations using the same bucket need separate review.
3. Use database read access for inventory and add permission to insert into `File` for backfill. Both modes only list and HEAD objects. The separate purge worker needs conditional object deletion, bucket versioning access, version listing and version deletion.
4. Schedule the first inventory before any project with legacy references reaches its purge date. Prefer a quiet period. The command scans references in pages of 100 rows, holds a read-only database snapshot for up to ten minutes and keeps a summary per distinct key in memory. Object listings and metadata reads happen outside that snapshot. Avoid concurrent changes to the reviewed keys.

## Capture and review

Use a restricted, writable directory such as `/secure`. In a disposable container, mount it on persistent storage so the report survives until review and verification. Reports contain owner IDs and potentially sensitive filenames. The command creates a new file with mode `0600`, refuses to overwrite it and prints aggregate counts.

```sh
pnpm --filter @usertour/server files:inventory --report /secure/before.json
```

The scanner compares visible bucket objects with user avatars, project logos, themes, content, historical and current versions, steps, and both localized and backup data. It includes soft-deleted projects and disabled translations. It matches absolute URLs under the configured origin and base path. It ignores inline data, other origins and managed upload prefixes. It never fetches a URL found in content.

| Status | Review action |
| --- | --- |
| `candidate` | One observed owner and one recognized purpose. Verify independently before approving. |
| `tracked` | A matching uploaded file already exists. No action needed. |
| `shared`, `ambiguous` | Multiple owners, uncertain uses or insufficient metadata. Investigate manually. |
| `missing`, `unreferenced` | A referenced object is absent, or a listed object has no observed owner. Keep for reconciliation. |
| `changed` | The stored identity or object metadata conflicts with a prior record. Check the deployment and object history. |
| `held` | A purge preserved this key for investigation. The reason remains in `LegacyFileHold` after project removal. |

Save a separate restricted copy as `reviewed.json`. For each candidate, verify the **entire key and its version history** belong exclusively to this owner and installation. Use trusted evidence such as historical upload records and bucket audit logs. Check for references outside the scanned fields and across older CDN domains. A single observed URL and the HEAD content type alone cannot prove ownership or validate image bytes.

Change only `"approved": false` to `"approved": true` for each confirmed candidate. Leave uncertain entries untouched. Protect the reviewed copy like any other privileged input.

## Apply and verify

```sh
pnpm --filter @usertour/server files:inventory --apply /secure/reviewed.json
pnpm --filter @usertour/server files:inventory --report /secure/after.json
```

Apply repeats inventory and checks the storage identity, path, owner, purpose, size, content type and ETag against each approval. A stale or duplicate approval aborts the batch. Generate a fresh report and repeat review if anything changed. Inserts run in one transaction. Reapplying matching approvals inserts zero rows.

Confirm the reviewed objects now show `tracked`. Backfill creates `UPLOADED` records with unknown uploader, leaves existing URLs and document JSON intact and makes no object changes. Repeat the inventory after retiring the old signer and waiting for outstanding upload signatures to expire. Restrict and dispose of reports under your operational retention policy.

## What happens at project purge

The worker saves unresolved references before dropping project data. For projects with reviewed legacy files it scans across owners again, checks holds and compares object metadata. Shared, ambiguous or replaced objects stay in storage. The hold records the key, reason and creation time so the next inventory can still flag it. Resolve holds manually using independent evidence. Removing a project can otherwise make a shared object look exclusive to its remaining owner.

Only a reviewed project file can trigger exact-key deletion, including earlier versions and delete markers. Account files stay with the account. Storage failures leave project records in place for the normal purge retry. The storage check cannot lock concurrent external writes or invalidate CDN caches. Plan cache expiry or invalidation separately.
