# Usertour product

## Git and pull requests

- Check the working tree and remote before editing. Preserve unrelated work. Start new work on a dedicated branch from the latest remote base.
- Review the diff and run relevant checks. Commit, push, or open a PR only within the requested scope. Do not push directly to integration branches or bypass protections.
- After opening or updating a PR, report its URL, head, base, and check results, then stop. The user merges manually by default.
- Only perform a merge if the user explicitly asks you to merge that specific PR. If unclear, ask. Never enable auto-merge, enqueue a PR for merging, or combine PR creation and merging in one operation.
- Treat promotion from `staging` to `main` as a separate release. A push to `main` can trigger production deployment.

### Choosing a PR target

Default to `staging` for internal work unless the user specifies another base. Verify the actual target for contributions, existing PRs, and stacked changes.

- **Independent changes** — For fixes, documentation, or features that can be tested and merged on their own, branch from the latest `origin/staging` and open a PR directly to `staging`. Multiple independent PRs can each follow this path.
- **Changes that must ship together** — If merging part of a feature or refactor would leave `staging` incomplete or unsafe, create a temporary integration branch (for example, `refactor/email-system`) from the latest `origin/staging`.
  1. Branch each part from the latest remote integration branch and target its PR there. Start dependent parts after their prerequisites have merged. Apply changes to the integration branch only through PRs.
  2. Once all parts have merged, review the combined diff against the latest `origin/staging`, run the affected regression tests, and open one PR from the integration branch to `staging`.
  3. Check CI for each part and the final PR. The same manual merge rules apply to every PR.

## Development

- Use pnpm from the workspace root. Check [the CI workflow](.github/workflows/tests.yml) for the affected apps and shared packages. Run `pnpm build:deps` when shared build outputs are needed.
- Run Biome on changed source files and the affected packages’ type checks and tests. For SDK changes, consider the browser tests in `packages/e2e`. Report any checks skipped and why.
- For GraphQL changes, use `pnpm --filter @usertour/server prisma:generate` and `pnpm gql:generate` as in CI. Review the resulting changes in `packages/data/src/generated` instead of hand-editing generated files.
- Check migrations for compatibility with existing data. Keep destructive database operations out of routine validation.
- Follow [the ADR conventions](docs/adr/README.md). Supersede accepted decisions in a new record.

## Documentation

- Maintain user guides, API and SDK usage, self-hosting instructions, and troubleshooting in [usertour/docs](https://github.com/usertour/docs), usually checked out at `../docs`. Verify the remote before editing. If the checkout is unavailable, report the outstanding docs work.
- Keep engineering notes in this repository under `docs/adr/`, `docs/architecture/`, and `docs/conventions/`. Link from the README and `.env.example` files to [docs.usertour.io](https://docs.usertour.io) instead of copying full guides here.
- When behavior or configuration changes, check the relevant public pages and examples against the implementation. For environment variables, update `open-source/env.mdx` in the docs repository with defaults and upgrade notes. Prefer existing pages, check `docs.json` navigation for new pages, and run `mint validate` and `mint broken-links` there.
- For cross-repository changes, verify each repository's base branch separately. Cross-link the product and documentation PRs and note any release timing requirements.

## Configuration and deployment modes

- Share code paths across Cloud and self-hosted deployments. Prefer explicit configuration or capability checks for behavior that can vary within either deployment mode.
- Reuse existing settings, feature flags, service availability checks, and permissions before adding a new option.
- Reserve `isSelfHostedMode` and `IS_SELF_HOSTED_MODE` for behavior tied to the deployment model, such as billing, licensing, or initial administrator setup. When introducing a check, explain why configuration or a capability would be insufficient. See [ADR 0027](docs/adr/0027-deployment-independent-configuration.md).
