import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import type { Effect } from 'effect'

/**
 * DeploymentTriggerSource — the public entry point for "what can START a deployment".
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────
 * Before this interface, "what triggers a deploy" was scattered across four call sites
 * with no shared abstraction:
 *
 *   `DeploymentService.triggerDeployment`   the API request path
 *   `github.webhooks.controller`           webhooks — and `push` was explicitly SKIPPED
 *   `github-webhook-dispatch.dispatchPrEvent` PR events — provisions DNS/routes but
 *                                          never deploys the PR commit
 *   `rollbackDeployment` / `retryDeployment` separate methods with their own payloads
 *
 * Adding "deploy on push", "deploy on a schedule", or "deploy from a Docker Hub webhook"
 * therefore meant editing all of the callers rather than adding one file. This seam
 * inverts that: each origin becomes a `DeploymentTriggerSource`, registered under
 * `DEPLOYMENT_TRIGGER_SOURCES`, and the registry answers "which source owns this event,
 * and what trigger input does it produce?".
 *
 * ── WHY IT RETURNS A `DeploymentTriggerInput` AND NOT A DEPLOYMENT ─────────
 * A trigger source must NOT know how to deploy. It translates an external event into the
 * one input shape `DeploymentService.triggerDeployment` already accepts, so every
 * validation path (authz, runtime constraints, state machine, storage, builders) stays in
 * ONE place. A source that called the service directly would re-implement them and drift.
 *
 * ── WHY `matches()` IS SEPARATE FROM `toTriggerInput()` ────────────────────
 * A webhook payload can only decide "is this mine?" cheaply, while building the input may
 * need lookups (resolve the repo to a service, pick the branch). Splitting them lets the
 * registry choose a source without paying for those lookups, and keeps the "no source
 * matched" answer cheap and explicit.
 */
export type DeploymentTriggerSource<R = never> = {
    /** Dispatch key, lowercase: "api" | "github-push" | "github-pull-request" | "schedule" | … */
    readonly sourceId: string

    /**
     * Whether this source owns the given event.
     *
     * `event` is intentionally `unknown`: each source validates its own payload shape.
     * A source must return `false` rather than throw on a payload it does not recognise,
     * so one malformed delivery cannot break dispatch for the others.
     */
    matches(event: DeploymentTriggerEvent): boolean

    /**
     * Translate the event into the inputs `triggerDeployment` accepts.
     *
     * Called only after `matches()` returned true, so it may assume the event shape —
     * and it SHOULD fail with a domain error when the event is well-formed but the deployment
     * cannot be built. "Nothing to deploy" (e.g. no service is linked to that repository) is `null`.
     *
     * It answers a LIST because one event can name several deployments: a repository may be
     * linked to more than one service (a monorepo), and a push to it must deploy each of them.
     * A source that deploys one thing returns a one-element list.
     *
     * `R` is what the source reads while it runs (a lookup port); it is yielded, never injected.
     */
    toTriggerInput(
        event: DeploymentTriggerEvent
    ): Effect.Effect<readonly DeploymentTriggerInput[] | null, unknown, R>

    /**
     * Whether this source can fire right now.
     *
     * Separating this from `matches()` is what lets a source be registered but inert —
     * for example a push source on a platform with no repo→service link — and report why
     * instead of silently never matching.
     */
    isEnabled(): boolean

    /** Reason when `isEnabled()` is false. */
    disabledReason(): string
}

/**
 * The event envelope a source receives.
 *
 * Deliberately generic rather than a union of every webhook body: a new source must be
 * addable without editing this file. `payload` is the provider's parsed webhook body or
 * the API request body; `kind` tells the source which one to expect.
 */
export type DeploymentTriggerEvent = {
    /** Where the event came from: "api" | "github" | "gitlab" | "schedule" | … */
    readonly provider: string
    /** The provider's event name, e.g. "push" | "pull_request" | "deployment". */
    readonly eventName: string
    /** The raw parsed body. Sources narrow it themselves. */
    readonly payload: unknown
    /** Set when the caller already knows the service (API path). */
    readonly serviceId?: string | null
    /** Set when the caller already knows the project. */
    readonly projectId?: string | null
}

/**
 * Re-exported so a source implementation needs only this one import.
 *
 * `DeploymentTriggerInput` is the contract's own type — redefining it here would be a
 * second source of truth for the most important shape in the trigger path.
 */
export type { DeploymentTriggerInput }
