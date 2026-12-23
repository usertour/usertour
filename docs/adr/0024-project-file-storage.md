# 0024: Project file storage — every uploaded file belongs to a project and is deleted with it

- **Date:** 2026-12-13
- **Status:** Accepted (amends [0023](0023-project-deletion.md) §6: the purge deletes the project's uploaded files)

## Context

Images (project logo, theme images and avatar, content images and icons) were uploaded straight from the browser: `createPresignedUrl` returned a presigned PUT for `{uuid}/{fileName}` in one public S3 bucket, and the browser stored the resulting URL in project data. Nothing else recorded the upload. Several problems followed:

- **Project deletion wasn't complete.** ADR 0023's purge erases every row of a project, but it couldn't find the project's files: they were known only as URLs inside JSON, and copying content between projects copied those URLs, so one object could be shown by several projects. 0023 listed this as an open consequence; for GDPR erasure it has to close.
- **Uploads were unchecked.** Size limits existed only in the web app. The browser chose the stored type, so anything could be put into a public bucket, under the assets domain.
- **Self-hosting without S3 had no storage.** Without AWS settings, uploads fell back to base64 `data:` URLs inside content JSON (#69).
- **Configuration was confusing.** The variables were `AWS_S3_*` for any S3-compatible service; `AWS_S3_DOMAIN` held a full URL; the endpoint was documented as required although only non-AWS services need it (#103); path-style addressing for MinIO and others couldn't be set (#434). Two places read the settings, one from raw environment variables.

## Decision

### 1. Every managed file is a `File` row owned by a project

- `File`: `id` (UUID v4 in Postgres's native `uuid` column), `projectId` (foreign key, restrict), `key`, `purpose`, `mimeType`, `size`, `status` (`PENDING` → `PROCESSING` → `UPLOADED`), `createdByUserId`, `legacy`, `createdAt`, `updatedAt`, `completedAt`; unique `(projectId, key)`.
- The id appears in public URLs, so it is random v4: unguessable and free of timestamps. It is never used for ordering; `createdAt` is.
- The server generates the id: the upload path with `randomUUID()`, because the pending key is built from it before the insert; the legacy backfill through Prisma's `@default(uuid())`. The column has no database default. Prisma's `cuid()` is cuid v1, which carries a timestamp and little randomness, so it is not used here. An id the server forgets to set still comes out as v4, and the column rejects anything that isn't a UUID.
- Keys: `pending/{id}` while uploading; `projects/{projectId}/{id}.{ext}` once published. One project's files share one prefix.
- A file belongs to the project, not to an environment or a version: content copied between environments or versions shares the file.
- Code: `modules/storage` holds the drivers only; `modules/files` holds the model, the GraphQL API, the local file routes, cleanup, the legacy backfill and the purge step.

### 2. Two drivers: S3 or the local disk

- `STORAGE_TYPE` (`s3` | `local`) forces a driver. Unset, S3 is used when any S3 setting is present (bucket, endpoint or keys; a region alone doesn't count, it is often set for other AWS clients); otherwise the **local driver** stores files under `STORAGE_LOCAL_PATH`. Self-hosting works without S3; the shipped docker-compose mounts a volume there.
- S3 means any S3-compatible service: `STORAGE_S3_ENDPOINT` (non-AWS only), `STORAGE_S3_FORCE_PATH_STYLE` (#434), and `STORAGE_S3_PRESIGNED_URL_BASE` for upload URLs when the endpoint the server uses isn't reachable from browsers (e.g. `http://minio:9000`).
- The local driver serves what S3 and its CDN would: `PUT /api/files/upload/{id}?token=…` takes the upload, `GET /api/files/projects/{projectId}/{id}.{ext}` serves published files and nothing else.
- When `STORAGE_TYPE` forces a driver whose settings are incomplete, the boot fails. Any other problem (incomplete settings without `STORAGE_TYPE`, an unwritable local path) logs why and turns uploads off: `globalConfig.fileUploadEnabled` is false and every upload entry point in the web app is disabled with a hint.

### 3. Upload: quarantine, verify, then publish

1. `createFileUpload(projectId, purpose, contentType, size)` (capability `file:upload`, Editor and above) checks the type against the image allowlist and the size against the purpose's limit (§5), creates a `PENDING` row and returns an upload URL valid for 15 minutes. It takes no file name: the published name is the file id and the extension of the type the bytes turn out to be.
2. The browser PUTs to `pending/{id}`. The presigned URL signs only `Content-Type: application/octet-stream` and `Content-Length`, so whatever the bytes are, a pending object is served as a download and never rendered, even from a public bucket.
3. `completeFileUpload(fileId)` claims the row with one conditional update (`PENDING` → `PROCESSING`, caller still has the capability on the project, project not deleted, created less than an hour ago). Only the claimer works; a concurrent call gets "in progress" and retries, and a call on an `UPLOADED` row gets its URL. Nothing is deleted on this path, so a losing request can't remove the winner's file.
4. The claimer reads the first 64 KiB of the object: size against the limit, the real type from its first bytes (a JPEG declared as `image/png` is published as `.jpg`), and for raster images the dimensions in the header against the pixel limit (§5). SVGs are sanitized. It then publishes to the final key with that type. The copy is conditional on the ETag it inspected, so a second PUT to the still-valid upload URL can't swap the bytes after the check. Where the backend can't copy conditionally, for SVGs and the local driver, and for an image whose dimensions lie past the first 64 KiB (a JPEG with large metadata), it reads the whole file, checks it again and writes those bytes instead. It never falls back to an unconditional copy.
5. A failure before publishing deletes the pending object and the row. After publishing, it re-reads the row first (the update may have committed before the error) and cleans up only what isn't `UPLOADED`.
6. While these steps run, the web app shows the chosen file from memory (a `blob:` URL) and saves only the published URL, so a preview can never end up in content or a theme. Publishing, saving a theme, leaving the builder (Exit, Save & Leave), saving a builder sub-view (a step, tab, block or item) and closing the tab wait for running uploads; leaving the editor some other way aborts the upload, and the cleanup job removes what was never completed. Choosing a different icon (built-in, URL, default, none) while one uploads aborts that upload, so it can't overwrite the newer choice when it finishes. A failed upload shows a toast and the user picks the file again; nothing retries it.

### 4. Public URLs and caching

- `{STORAGE_PUBLIC_URL}/projects/{projectId}/{id}.{ext}`. With S3, `STORAGE_PUBLIC_URL` is required: the CDN or bucket URL files are read from. With the local driver it defaults to `{API origin}/api/files`; setting it puts a CDN in front.
- Published objects never change (a new upload gets a new id): `Cache-Control: public, max-age=31536000, immutable, s-maxage=86400`. Browsers keep a file for a year; CDNs keep it a day, so a deleted file drops out of edge caches within a day of the purge.
- SVGs are stored with `Content-Disposition: attachment`: `<img>` ignores it, and opening the URL directly downloads instead of running a document. Raster images stay inline.
- Files served by the local driver come from the app's own origin, so they also get `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'`.
- The bucket stays one public bucket; no prefix policy. Legacy files sit at its root (§7), and some services (R2) only offer bucket-wide public access. For Usertour Cloud the bucket itself isn't public: only the CDN reads it, and the CDN blocks `/pending/*`.

### 5. Size limits per purpose, and a pixel limit

`PROJECT_LOGO` 1 MiB, `CONTENT_ICON` 1 MiB, `THEME_IMAGE` 2 MiB, `THEME_AVATAR` 2 MiB, `CONTENT_IMAGE` 10 MiB, in `@usertour/constants` and shared by server and web. The server enforces them on the declared size at create and on the stored size at complete; the web checks first only to fail fast. The purpose doesn't change permissions: setting a logo is still gated by the project update.

Raster images of any purpose are also limited to 50 megapixels. A small, highly compressed file can declare dimensions that take gigabytes to display (about 4 bytes per pixel), in the builder and in every end user's browser the SDK shows it in. The server reads the dimensions from the header without decoding the image; the web doesn't check first, and the error shows in the upload toast. 50 MP still lets full-size photos from 48–50 MP phone cameras through. SVG has no pixel size and isn't checked. Animation frames aren't counted: APNG and WebP frames must fit the canvas, and browsers enlarge a GIF's canvas only for its first frame, which the check includes.

### 6. Deletion

- **Project purge.** `ProjectPurgeService` emits `project.purging` after the environment teardown and before the content tree goes; the files module deletes the project's files in the listener, and a storage error fails the purge, which 0023's one-hour reschedule retries. Rows go 200 at a time, objects first, so a purge that stops half-way still knows what is left; each row's object goes, and for a non-legacy row its `pending/{id}` too, since publishing deletes the pending copy only on a best-effort basis. Then everything under `projects/{projectId}/` is swept, including temp files a crashed local write left there. An object shared by several projects (§7) is deleted only with the last row that has its key.
- **Abandoned uploads.** An hourly job (`:45`, one per cluster) removes `PENDING` / `PROCESSING` rows older than 24 hours with their pending object and anything already published for them. Completing only claims rows younger than an hour, so the job never races a live upload.
- **Leftovers in `pending/`.** Nothing in `pending/` older than 24 hours can still be used: a temp file from a local write a crash cut short, or a published file's pending copy that couldn't be deleted. On the local driver the same job deletes them. On S3, a bucket lifecycle rule that expires `pending/` after 1–2 days does this; the deployment docs recommend one.
- **Storage unavailable.** A project with file rows that still need storage isn't purged until storage is back; one without is purged as before.

### 7. Files uploaded before this change ("legacy")

Old uploads live at `{uuid}/{fileName}` in S3 and are known only as URLs in project data, possibly shared between projects.

- **Manual one-off backfill CLI.** Rather than running automatically on startup or gating project purges, legacy registration is an explicit CLI command (`pnpm --filter @usertour/server files:backfill-legacy -- --dry-run` / `--apply`, or `node /app/apps/server/dist/cli/backfill-legacy-files` in the container). It connects directly to Postgres and S3 (without booting Nest, HTTP, or BullMQ), scans every place project data stores URLs (project logo, theme settings and variations, content config, version data and config, step data, target, trigger, settings and screenshot, localized versions and their backup; soft-deleted rows included), matches URLs under `STORAGE_PUBLIC_URL`, `AWS_S3_DOMAIN`, and any extra `--domain <url>` flags, keeps only keys shaped `{uuid}/{name}`, and checks each object with a HEAD. By default (`--dry-run`) it prints what it found (files per project, files shared between projects, missing objects, non-image types) without writing anything; `--apply` gives every project that uses an existing object its own row (`legacy = true`, idempotent via unique `(projectId, key)`).
- **No runtime gating.** Project purges never wait for a backfill and never scan project JSON on the fly. Self-hosted installations that never run the CLI simply leave pre-upgrade S3 objects untouched while all newly uploaded files are tracked and deleted normally. Installations that run `--apply` (such as Usertour Cloud) then delete each registered legacy object only with the last project row that references its key, serialized with row-level `FOR UPDATE` locks.
- **Template images** (`TEMPLATE_IMAGE_URLS` in `@usertour/constants`) are in the cloud bucket under the legacy layout but belong to Usertour; every new modal points at one. They are never registered, so no purge deletes them.
- The local driver never held legacy files, so the CLI refuses to run unless S3 storage is configured.

### 8. Configuration names

Variables follow `STORAGE_<scope>_*`: no scope for settings of either driver (`STORAGE_TYPE`, `STORAGE_PUBLIC_URL`), `LOCAL` and `S3` for one driver's (`STORAGE_LOCAL_PATH`, `STORAGE_S3_REGION`, `_ENDPOINT`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_BUCKET`, `_FORCE_PATH_STYLE`, `_PRESIGNED_URL_BASE`). The old `AWS_S3_*` names keep working as fallbacks with no warning, so existing deployments need no change; `AWS_S3_DOMAIN` stands in for `STORAGE_PUBLIC_URL` only while S3 is the driver, so a leftover value can't redirect local files. Everything is read once into the `storage.*` config.

### 9. No base64 fallback

Uploads never turn into `data:` URLs anymore. Existing ones keep rendering; nothing migrates them.

## Consequences

- Deleting a project deletes its uploaded images, so a project deletion is complete erasure once the grace period and CDN cache expiry (up to a day) have passed.
- Self-hosted instances without S3 now store uploads on local disk and must keep that directory on a volume, back it up, and allow 10 MB request bodies on the upload route. Local storage suits a single instance; several instances need S3 or a volume they all share.
- Each installation needs a bucket of its own. Two installations sharing one (e.g. staging restored from a production dump) would delete each other's files when purging.
- With bucket versioning on, deleted objects survive as noncurrent versions; they must expire for the deletion to be complete.
- Upload takes three requests instead of two, and the S3 IAM user needs `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` and `s3:ListBucket` (the purge sweep lists the project prefix).
- Browser tabs open across the upgrade use the removed mutation and must reload before uploading.
- Installations that do not run the manual legacy backfill CLI leave pre-upgrade S3 objects untouched in storage; newly uploaded files are still tracked and deleted with their project. Operators who want pre-upgrade S3 objects erased on project deletion (such as Usertour Cloud) run the CLI once after upgrading (`--dry-run` to inspect, then `--apply`).
- A file belongs to the project it was uploaded in. Content copied into another project keeps pointing at it, so purging the source project breaks the image there too; it has to be uploaded again in the other project. The same goes for a legacy URL copied into a live project after the backfill: it has no row there, so the purge of the project it came from deletes it. That is the intended outcome, since the file is the purged project's data. Legacy URLs under a domain other than the configured ones aren't found.
- Only images can go in this bucket. Anything that must not be public (attachments, survey file answers, exports) needs a private bucket and signed URLs.

## Alternatives Considered

- **Find files by scanning URLs at purge time, without rows.** Every purge would scan all projects to learn whether another one still uses a file, and abandoned uploads would never be found. Rows make both a lookup.
- **Keep the browser's upload as the final object.** No verification point: the stored type and size would be whatever the browser sent, in a public bucket.
- **A private `pending/` prefix through a bucket policy.** Needs policy changes on every existing bucket, and R2's public access is bucket-wide. Signing `application/octet-stream` makes pending objects inert without touching bucket settings.
- **Signing `Content-Disposition` on the upload URL.** Would need a CORS `AllowedHeaders` change on existing buckets.
- **An unconditional copy when the conditional copy isn't supported.** Lets a second PUT publish unchecked bytes to a public bucket; writing the inspected bytes costs one read of at most 10 MB.
- **Decoding images on the server to check them.** Needs a native image library, and decoding a 50 MP image takes hundreds of MB of memory. The pixel limit only needs the dimensions, which the header holds.
- **Storing `fileId` in content JSON instead of the URL.** The URL already contains project and file id, and the SDK and themes read URLs. Not worth a data migration.
- **Rejecting SVG.** The image block, icon picker and theme avatar accept SVG today; sanitizing plus `attachment` keeps it safe.
- **Keeping the base64 fallback.** It bloats content JSON and SDK payloads, and with the local driver every instance has storage.
- **Keeping `createPresignedUrl` beside the new API.** It would keep creating untracked objects that no purge can find.
- **Leaving legacy files alone.** Their projects would never be fully erased. Registering them is a one-off cost.
- **Prefix-restricted public read or a separate asset domain.** Old links must keep working, and nothing executes on the asset domain. Not now.

## Future Extensions

All managed files are project-owned. No file is owned by a user today: `User.avatarUrl` only stores the OAuth provider's URL, so deleting an account drops the row and involves no storage. If user-owned files (e.g. uploaded personal avatars) are added:

- make `File.projectId` nullable, add a nullable `userId`, and a CHECK that exactly one owner is set;
- key them `users/{userId}/{fileId}.{ext}`, entirely apart from `projects/`;
- account deletion deletes the user's rows and sweeps `users/{userId}/`; project purges never touch `users/`.

All of this is additive: existing project files, their URLs and the purge stay as they are.

## Triggers to Revisit

- Non-image uploads (attachments, survey file questions, exports) → a private bucket with signed URLs, not this one.
- User-owned files → Future Extensions above.
- Erasure must not wait for CDN expiry → CDN invalidation on purge, or a shorter `s-maxage`.
- Storage costs matter → quotas per project and a sweep of uploaded files no content references any more.
- Cloud and long-running S3 installations have finished backfilling → consider dropping the manual legacy backfill CLI and the `AWS_S3_DOMAIN` matching.
