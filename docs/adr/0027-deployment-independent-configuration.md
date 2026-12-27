# 0027: Prefer explicit configuration over deployment mode checks

- **Date:** 2026-12-27
- **Status:** Proposed

## Context

One self-hosted operator may want to publish its own terms on the sign-in page. Another may handle agreements outside Usertour. A check on `isSelfHostedMode` gives both operators the same behavior and leaves them no way to express that choice through configuration.

## Decision

For new or changed behavior, ask whether two installations in the same deployment mode could reasonably need different outcomes. If so, use the setting, service availability, or capability that answers the question directly. Share the implementation across Cloud and self-hosted deployments.

| Question | What to check |
| --- | --- |
| Should the dashboard load PostHog? | The configured project key and browser privacy signals, as described in [ADR 0026](0026-dashboard-telemetry.md). |
| Which legal links should a configurable sign-in form display? | Show a link for each terms or privacy URL the operator supplies. |
| Can a user delete a project? | The instance's deletion setting and the user's `project:delete` capability, as described in [ADR 0023](0023-project-deletion.md). |

Reuse existing settings before introducing a new option. For example, a configured URL can determine whether to show a link without a separate enable flag. Keep authorization and license enforcement on the server even when the UI uses the same decision to hide an action.

Reserve `IS_SELF_HOSTED_MODE` and its application field `isSelfHostedMode` for decisions that depend on who operates the instance. Examples include selecting the billing or licensing workflow and bootstrapping the first system administrator. Keep the check where that decision is made and expose the result to callers. Explain in the change why configuration or a capability alone cannot express the distinction.

## Consequences

Operators can choose the same behavior across deployment modes. Tests can vary the relevant setting while holding deployment mode fixed. Each new option adds a default to document and a configuration path to test. Review existing mode checks as their behavior changes, keeping unrelated refactors out of scope.

## Alternatives Considered

- **Infer feature availability from deployment mode.** This saves configuration at first but couples unrelated product decisions to a single flag.
- **Add a flag for every feature.** Duplicate controls allow contradictory states, such as enabling a link without a destination.
- **Ban deployment-mode checks in CI.** A blanket ban would also flag legitimate differences in instance ownership and administration.

## Triggers to Revisit

Revisit this decision if a new deployment model changes who manages billing or administration, or if multiple services repeatedly resolve the same configuration and permissions differently.
