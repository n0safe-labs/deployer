import { Context, Effect } from 'effect'

import {
    CANARY_FAILURE_CODES,
    CanaryUpgradeRefused,
} from './canary-upgrade.errors'

import type {
    CanaryReleaseTargetPayload,
    SignedCanaryReleaseTarget,
} from './canary-upgrade.rules'

/**
 * Ports the canary upgrade service yields per operation.
 *
 * `static readonly live` implementations are honest refusals until a real
 * adapter is wired: each fails with `CanaryUpgradeRefused` (code
 * `dependency_missing`) naming the dependency and the manual path an operator
 * can take instead of pretending a rollout happened.
 */

const refused = (
    reason: string,
    dependency: string,
    manualPath: string
): Effect.Effect<never, CanaryUpgradeRefused> =>
    Effect.fail(
        new CanaryUpgradeRefused({
            code: CANARY_FAILURE_CODES.DEPENDENCY_MISSING,
            reason,
            dependency,
            manualPath,
        })
    )

// ─── Provisioner ─────────────────────────────────────────────────────────────

export type CanaryProvisionerPortShape = {
    readonly applyRelease: (
        target: SignedCanaryReleaseTarget
    ) => Effect.Effect<void, CanaryUpgradeRefused>
    readonly rollbackRelease: (
        previousTarget: CanaryReleaseTargetPayload
    ) => Effect.Effect<void, CanaryUpgradeRefused>
}

export class CanaryProvisionerPort extends Context.Service<
    CanaryProvisionerPort,
    CanaryProvisionerPortShape
>()('orchestrator/CanaryProvisionerPort') {
    static readonly live = class CanaryProvisionerPortImpl implements CanaryProvisionerPortShape {
        applyRelease(): ReturnType<CanaryProvisionerPortShape['applyRelease']> {
            return refused(
                'The release provisioner adapter is not configured on this node.',
                'release-provisioner',
                'Manual procedure: apply the release target to the control plane with Docker Compose/Swarm, or run the CLI upgrade manually.'
            )
        }

        rollbackRelease(): ReturnType<
            CanaryProvisionerPortShape['rollbackRelease']
        > {
            return refused(
                'The release provisioner adapter is not configured on this node.',
                'release-provisioner',
                'Manual procedure: restore the previous control-plane images with Docker Compose/Swarm.'
            )
        }
    }
}

// ─── Node agent ──────────────────────────────────────────────────────────────

export type CanaryAgentPublishInput = {
    readonly nodeId: string
    readonly target: SignedCanaryReleaseTarget
}

export type CanaryAgentRollbackInput = {
    readonly nodeId: string
    readonly previousTarget: CanaryReleaseTargetPayload
}

export type CanaryAgentPortShape = {
    readonly publishTarget: (
        input: CanaryAgentPublishInput
    ) => Effect.Effect<void, CanaryUpgradeRefused>
    readonly rollbackAgent: (
        input: CanaryAgentRollbackInput
    ) => Effect.Effect<void, CanaryUpgradeRefused>
}

export class CanaryAgentPort extends Context.Service<
    CanaryAgentPort,
    CanaryAgentPortShape
>()('orchestrator/CanaryAgentPort') {
    static readonly live = class CanaryAgentPortImpl implements CanaryAgentPortShape {
        publishTarget(): ReturnType<CanaryAgentPortShape['publishTarget']> {
            return refused(
                'The node-agent adapter is not configured on this node, so the target cannot be published to agents.',
                'node-agent',
                'Manual procedure: update the node-agent container on each node to the target image, then restart the agent.'
            )
        }

        rollbackAgent(): ReturnType<CanaryAgentPortShape['rollbackAgent']> {
            return refused(
                'The node-agent adapter is not configured on this node, so agents cannot be rolled back automatically.',
                'node-agent',
                'Manual procedure: restore the previous node-agent image on each node and restart the agent.'
            )
        }
    }
}

// ─── SLO soak ────────────────────────────────────────────────────────────────

export type CanarySoakEvaluateInput = {
    readonly nodeId: string
    readonly since: string
    readonly until: string
}

export type CanarySoakEvaluation = {
    readonly status: 'within_budget' | 'burning' | 'unknown'
    readonly burnRate: number | null
    readonly errorRate: number | null
    readonly p95Ms: number | null
    readonly detail?: string
}

export type CanarySoakPortShape = {
    readonly evaluate: (
        input: CanarySoakEvaluateInput
    ) => Effect.Effect<CanarySoakEvaluation, CanaryUpgradeRefused>
}

export class CanarySoakPort extends Context.Service<
    CanarySoakPort,
    CanarySoakPortShape
>()('orchestrator/CanarySoakPort') {
    static readonly live = class CanarySoakPortImpl implements CanarySoakPortShape {
        evaluate(): ReturnType<CanarySoakPortShape['evaluate']> {
            return refused(
                'The SLO soak source is not configured on this node, so the canary cannot be evaluated.',
                'slo-telemetry',
                'Manual procedure: inspect the canary node health on the dashboard, then call rollback if it is burning.'
            )
        }
    }
}

// ─── Migration compatibility preflight ───────────────────────────────────────

export type CanaryMigrationPreflightCode =
    | 'SCHEMA_BEHIND'
    | 'SCHEMA_AHEAD'
    | 'SCHEMA_INCOMPATIBLE'
    | 'MIGRATION_PREFLIGHT_UNAVAILABLE'

export type CanaryMigrationPreflightInput = {
    readonly currentVersion: string
    readonly targetVersion: string
    readonly targetSchemaGlobal: string
    readonly targetSchemaLocal: number
    readonly minAppVersion: string
}

export type CanaryMigrationPreflightResult =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: CanaryMigrationPreflightCode
          readonly reason: string
          readonly dependency?: string
          readonly manualPath?: string
      }

export type MigrationCompatibilityPreflightPortShape = {
    readonly check: (
        input: CanaryMigrationPreflightInput
    ) => Effect.Effect<CanaryMigrationPreflightResult, CanaryUpgradeRefused>
}

export class MigrationCompatibilityPreflightPort extends Context.Service<
    MigrationCompatibilityPreflightPort,
    MigrationCompatibilityPreflightPortShape
>()('orchestrator/MigrationCompatibilityPreflightPort') {
    static readonly live = class MigrationCompatibilityPreflightPortImpl implements MigrationCompatibilityPreflightPortShape {
        check(): ReturnType<MigrationCompatibilityPreflightPortShape['check']> {
            return refused(
                'The cluster schema compatibility check is not available: cluster-schema-compatibility is not wired.',
                'cluster-schema-compatibility',
                'Manual procedure: verify the cluster and target schema versions are compatible before rolling out (see docs/ORCHESTRATOR migrations).'
            )
        }
    }
}

// ─── Clock ───────────────────────────────────────────────────────────────────

export type CanaryClockPortShape = {
    readonly now: () => Date
}

export class CanaryClockPort extends Context.Service<
    CanaryClockPort,
    CanaryClockPortShape
>()('orchestrator/CanaryClockPort') {
    static readonly live = class CanaryClockPortImpl implements CanaryClockPortShape {
        now(): Date {
            return new Date()
        }
    }
}
