# Usertour product

## Git and pull requests

- Check the working tree and remote before editing. Preserve unrelated work. Start new work on a dedicated branch from the latest remote base.
- Review the diff and run relevant checks. Commit, push, or open a PR only within the requested scope. Do not push directly to integration branches or bypass protections.
- After opening or updating a PR, report its URL, head, base, and check results, then stop. The user merges manually by default.
- Only perform a merge if the user explicitly asks you to merge that specific PR. If unclear, ask. Never enable auto-merge, enqueue a PR for merging, or combine PR creation and merging in one operation.
- For internal development, default to `origin/staging` unless the user specifies another base. Check the actual target for contributions and stacked changes. Treat promotion from `staging` to `main` as a separate release. A push to `main` can trigger production deployment.

## Development

- Use pnpm from the workspace root. Check [the CI workflow](.github/workflows/tests.yml) for the affected apps and shared packages. Run `pnpm build:deps` when shared build outputs are needed.
- Run Biome on changed source files and the affected packages’ type checks and tests. For SDK changes, consider the browser tests in `packages/e2e`. Report any checks skipped and why.
- For GraphQL changes, use `pnpm --filter @usertour/server prisma:generate` and `pnpm gql:generate` as in CI. Review the resulting changes in `packages/data/src/generated` instead of hand-editing generated files.
- Check migrations for compatibility with existing data. Keep destructive database operations out of routine validation.
- Follow [the ADR conventions](docs/adr/README.md). Supersede accepted decisions in a new record.

## Configuration and deployment modes

- Share code paths across Cloud and self-hosted deployments. Prefer explicit configuration or capability checks for behavior that can vary within either deployment mode.
- Reuse existing settings, feature flags, service availability checks, and permissions before adding a new option.
- Reserve `isSelfHostedMode` and `IS_SELF_HOSTED_MODE` for behavior tied to the deployment model, such as billing, licensing, or initial administrator setup. When introducing a check, explain why configuration or a capability would be insufficient. See [ADR 0027](docs/adr/0027-deployment-independent-configuration.md).
