import { Context } from 'effect'

import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import { setupStepIdSchema } from '@deployer/contracts-entities'
import type { NodeConfigRow, SetupRunRow } from '@deployer/schema/local'
import type {
    SetupIssue,
    SetupRunPhase,
    SetupSnapshot,
} from '@deployer/setup-contracts'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import type { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { projectRunState } from './setup-run-state'
import {
    validateSetupConfiguration,
    type SetupConfiguration,
} from './setup-validation'

import type { SetupRunRepositoryShape } from '../repositories/setup-run.repository'

export type SetupSnapshotShape = {
    /** Full, read-only projection. Idempotent; never mutates the run. */
    readonly build: () => SetupSnapshot
}

const PROTOCOL_VERSION = 1

/** The journal stores JSON; read back as the narrower JSON value type. */
function configurationOf(run: SetupRunRow | null): SetupConfiguration {
    return (run?.configurationJson ?? {}) as SetupConfiguration
}

/** The dashboard choice persisted by the gate, as a post-setup flag. */
const MANAGED_WEB_FLAG = 'setup.managedWeb'

/** A default title for a step the journal knows but no producer has announced. */
function titleOf(stepId: string): string {
    switch (stepId) {
        case 'initialize_swarm':
            return 'Starting the cluster'
        case 'start_api':
            return 'Starting the platform API'
        case 'await_api_boot':
            return 'Waiting for the API to boot'
        case 'promote_ingress':
            return 'Switching to the cluster ingress'
        case 'provision_database':
            return 'Set up the database'
        case 'ensure_empty':
            return 'Ensure database is empty'
        case 'run_migrations':
            return 'Run migrations'
        case 'seed_initial_data':
            return 'Initialize workspace data'
        case 'register_node':
            return 'Register this node'
        case 'finalize':
            return 'Finalize setup'
        default:
            return stepId
    }
}

/** The stable error code for a run that stopped in a given phase. */
function errorCodeFor(phase: SetupRunPhase | null): string {
    switch (phase) {
        case 'clustering':
            return 'SETUP_CLUSTER_FAILED'
        case 'installing':
            return 'SETUP_INSTALL_FAILED'
        case 'booting':
            return 'SETUP_API_NOT_READY'
        case 'handover':
            return 'SETUP_HANDOVER_FAILED'
        case 'verifying':
            return 'SETUP_VERIFICATION_FAILED'
        default:
            return 'SETUP_FAILED'
    }
}

class SetupSnapshotServiceImpl {
    constructor(
        private readonly runs: SetupRunRepositoryShape,
        private readonly phases: SetupPhase['Service'],
        private readonly nodeConfig: LocalNodeConfig['Service'],
        private readonly orchestration: OrchestrationStreamService['Service']
    ) {}

    build(): SetupSnapshot {
        const phase = this.phases.current()
        const run = runSyncUnwrapped(this.runs.latest())
        const node = runSyncUnwrapped(this.nodeConfig.find())
        const projection = projectRunState(phase, run)

        const steps = this.steps(run)
        const completed = steps.filter(
            (step) => step.status === 'completed' || step.status === 'skipped'
        ).length
        const progressPercent =
            projection.status === 'succeeded'
                ? 100
                : steps.length === 0
                  ? 0
                  : Math.round((completed / steps.length) * 100)

        const issues = this.issues(run, node, projection.status)
        const failed = projection.status === 'failed'
        const gateOpenedAt = run?.gateOpenedAt ?? null

        return {
            runId: run?.runId ?? '',
            revision: run?.revision ?? 0,
            revisions: {
                latest: run?.revision ?? 0,
                applied: run?.appliedRevision ?? null,
                editing:
                    projection.status === 'draft' ||
                    projection.status === 'ready'
                        ? (run?.revision ?? null)
                        : null,
                applying:
                    projection.status === 'applying'
                        ? (run?.revision ?? null)
                        : null,
                stale: null,
                lastFailed:
                    projection.status === 'failed'
                        ? (run?.revision ?? null)
                        : null,
            },
            status: projection.status,
            phase: projection.phase,
            operationId: run?.operationId ?? null,
            progressPercent,
            steps,
            issues,
            gate: {
                open:
                    gateOpenedAt !== null || projection.status === 'succeeded',
                openedAt: gateOpenedAt,
            },
            node: {
                nodeId: node?.nodeId ?? null,
                configuredAt: node?.configuredAt ?? null,
                setupState: node?.setupState ?? null,
            },
            versions: {
                deployment: null,
                cli: null,
                protocol: PROTOCOL_VERSION,
                ui: null,
            },
            destination: this.destination(run, node, projection.status),
            capabilities: {
                strategies: ['local', 'remote'],
            },
            ...(failed
                ? {
                      error: {
                          code: errorCodeFor(projection.phase),
                          message: run?.terminalMessage ?? phase.detail,
                          retryable: true,
                      },
                  }
                : {}),
        }
    }

    private steps(run: SetupRunRow | null): SetupSnapshot['steps'] {
        // The orchestration stream is the live source: it includes the API's
        // install steps once the job starts. The journal is the durable
        // fallback, so a snapshot taken before any event still has the steps a
        // previous attempt recorded.
        const current = this.orchestration.currentSnapshot()
        if (
            current !== null &&
            current.type === 'snapshot' &&
            current.steps.length > 0
        ) {
            return current.steps.map((step) => ({
                id: step.id,
                title: step.title,
                status: step.status,
                ...(step.description === undefined
                    ? {}
                    : { description: step.description }),
                logs: step.logs,
                ...(step.durationMs === undefined
                    ? {}
                    : { durationMs: step.durationMs }),
            }))
        }

        if (run === null) return []
        return runSyncUnwrapped(this.runs.listSteps(run.runId)).flatMap(
            (step) => {
                const parsed = setupStepIdSchema.safeParse(step.stepId)
                if (!parsed.success) return []
                return [
                    {
                        id: parsed.data,
                        title: titleOf(step.stepId),
                        status: step.status,
                        logs: step.logs ?? [],
                        ...(step.durationMs === null
                            ? {}
                            : { durationMs: step.durationMs }),
                    },
                ]
            }
        )
    }

    private issues(
        run: SetupRunRow | null,
        node: NodeConfigRow | null,
        status: SetupSnapshot['status']
    ): SetupIssue[] {
        if (run === null || status === 'succeeded') return []
        const result = validateSetupConfiguration(
            {
                configuration: configurationOf(run),
                providedSecrets: new Set(),
                // Once setup is done, "already complete" is the expected answer,
                // not an issue to render next to a finished run.
                node: node?.setupState === 'setup_done' ? null : node,
            },
            { requireSecrets: false }
        )
        return result.issues
    }

    private destination(
        run: SetupRunRow | null,
        node: NodeConfigRow | null,
        status: SetupSnapshot['status']
    ): SetupSnapshot['destination'] {
        if (status !== 'succeeded') return { url: null, kind: null }
        const managedWeb =
            node?.postSetupFlags?.[MANAGED_WEB_FLAG] === 'managed' ||
            run?.configurationJson?.managedWeb === 'managed'
        return {
            url: null,
            kind: managedWeb ? 'dashboard' : 'api-console',
        }
    }
}

/** The projection behind `session.snapshot` and the first event of a stream. */
export class SetupSnapshotService extends Context.Service<
    SetupSnapshotService,
    SetupSnapshotShape
>()('orchestrator/SetupSnapshotService') {
    static readonly live = SetupSnapshotServiceImpl
}
