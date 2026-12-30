# 0028: Store profile avatars as account files

- **Date:** 2026-12-29
- **Status:** Proposed

## Context

A member can belong to multiple projects and use the same photo in each. Project assets are deleted with their project. A member with a viewer role must also be able to change their own photo without acquiring project upload permissions.

## Decision

Extend the ownership model in [ADR 0024](0024-project-file-storage.md). Each file belongs to exactly one project or one account. Ownership determines access. The project upload API retains its project permissions. The user file API derives the owner from authentication and accepts only registered user file purposes. Both reuse the configured storage driver and signed upload flow.

The purpose determines the allowed input, size limit and how the server prepares the published image. `createUserFileUpload` records the purpose. `completeUserFileUpload` checks ownership and uses the stored purpose. `removeUserFile` removes only the current file for that purpose. The first supported user purpose is `PROFILE_AVATAR`.

The dashboard reads the published file through `uploadedAvatarUrl` and falls back to a locally generated Shapes avatar. The legacy `avatarUrl` field can contain arbitrary URLs and stays separate.

The browser accepts JPEG, PNG and WebP images up to 10 MiB. It applies rotation and cropping locally and sends only a square PNG crop up to 5 MiB. The server validates the input, limits decoding to 512 × 512 pixels, and publishes a 256 × 256 WebP without source metadata at `users/{userId}/{fileId}.webp`.

After writing the new object, the server locks the account row and swaps the active file for that purpose in one transaction. A partial unique index limits each account to one published photo. Replaced or removed files enter `DELETING` until storage deletion succeeds. The hourly upload cleanup retries failed deletions.

## Consequences

Anyone with a published URL can fetch the photo. Cached copies can remain after removal. Storage and CDN policies must cover `users/` and keep `pending/` private. The server runtime needs the native image processing dependency for its platform.

Deleting a project leaves member photos intact. An account erasure flow must remove its file rows and sweep the account prefix before deleting the account. A foreign key prevents deletion while file rows remain.

## Alternatives Considered

- Project ownership ties the lifetime of a shared photo to one project.
- External image URLs expose viewer requests to third parties.
- Overwriting a fixed object key makes stale cached photos and concurrent replacements harder to handle.

## Triggers to Revisit

Revisit delivery if photos require authenticated access or immediate cache invalidation, and revisit ownership if members need a different photo for each project.
