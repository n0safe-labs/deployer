import { createHash } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import type { LocalDatabaseError } from '@deployer/node-state'
import type { NodeConfigRow, SetupRunRow } from '@deployer/schema/local'
import type {
    SetupApplyInput,
    SetupConfigurationUpdate,
    SetupSnapshot,
    SetupValidationView,
} from '@deployer/setup-contracts'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import type { HandoverOrchestratorService } from '@/modules/setup-handover/services/handover-orchestrator/handover-orchestrator.service'
import type { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import type { SetupGateService } from '@/modules/setup-wizard/setup-gate/setup-gate.service'

import {
    SetupRunConflict,
    SetupRunDependency,
    SetupRunValidation,
    reasonOf,
} from '../setup-engine.errors'

import { projectRunState } from './setup-run-state'
import {
    toSetupTriggerPayload,
    validateSetupConfiguration,
    type SetupConfiguration,
    type SetupJsonValue,
} from './setup-validation'

import type { SetupSnapshotService } from './setup-snapshot.service'
import type {
    SetupRunPatch,
    SetupRunRepositoryShape,
} from '../repositories/setup-run.repository'

const PROTOCOL_VERSION = 1

/** Bound on the command-id replay window; it never grows with the run. */
const COMMAND_MEMORY = 100

/** The steps every apply announces before the first producer reports. */
function initialSteps(startsCluster: boolean): string[] {
    return [
        ...(startsCluster ? ['initialize_swarm'] : []),
        'start_api',
        'await_api_boot',
        'promote_ingress',
    ]
}

export type SetupRunShape = {
    readonly snapshot: () => SetupSnapshot
    readonly draft: () => {
        revision: number
        configuration: Record<string, SetupJsonValue>
        secrets: string[]
    }
    readonly health: () => {
        status: 'ok' | 'degraded'
        protocolVersion: number
        setupState: string
    }
    readonly destination: () => SetupSnapshot['destination']
    readonly update: (
        input: SetupConfigurationUpdate
    ) => Effect.Effect<SetupSnapshot, SetupRunFailure>
    readonly validate: (input: {
        revision: number
    }) => Effect.Effect<SetupValidationView, SetupRunFailure>
    readonly apply: (
        input: SetupApplyInput
    ) => Effect.Effect<SetupSnapshot, SetupRunFailure>
    readonly retry: (
        input: SetupRetryInput
    ) => Effect.Effect<SetupSnapshot, SetupRunFailure>
    readonly cancel: (
        input: SetupCancelInput
    ) => Effect.Effect<SetupSnapshot, SetupRunFailure>
    readonly reconcile: () => Effect.Effect<void>
}

type SetupRunFailure =
    | SetupRunConflict
    | SetupRunValidation
    | SetupRunDependency
    | LocalDatabaseError

/** The contract's update input, named locally to keep the service decoupled. */
type SetupConfigurationUpdateInput = SetupConfigurationUpdate

type SetupRetryInput = { readonly operationId: string }
type SetupCancelInput = { readonly operationId?: string }

type JournalPatch = SetupRunPatch

const now = (): string => new Date().toISOString()

function isRecord(value: unknown): value is Record<string, SetupJsonValue> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

/**
 * Pull secret-bearing fields out of a transitional patch.
 *
 * The contract carries secrets in `secrets`; the old wizard body still sends
 * them inline. They are accepted for compatibility but never written to the
 * journal — the whole point of the split is that SQLite holds no credential.
 */
function splitSecrets(patch: SetupConfiguration): {
    configuration: SetupConfiguration
    secrets: [string, string][]
} {
    const configuration: SetupConfiguration = { ...patch }
    const secrets: [string, string][] = []
    const take = (
        field: string,
        key: string,
        from: Record<string, SetupJsonValue>
    ) => {
        const value = text(from[key])
        if (value !== null) {
            secrets.push([field, value])
            Reflect.deleteProperty(from, key)
        }
    }

    take('admin.password', 'password', configuration)
    take('admin.password', 'adminPassword', configuration)
    take('database.url', 'existingDatabaseUrl', configuration)
    take('database.url', 'databaseUrl', configuration)
    take('join.token', 'joinToken', configuration)
    take('join.token', 'token', configuration)
    take('join.meshToken', 'meshJoinToken', configuration)

    for (const key of ['admin', 'database', 'swarm', 'remote'] as const) {
        const nested = configuration[key]
        if (!isRecord(nested)) continue
        const copy = { ...nested }
        if (key === 'admin') take('admin.password', 'password', copy)
        if (key === 'database') take('database.url', 'url', copy)
        if (key === 'swarm') take('join.token', 'joinToken', copy)
        configuration[key] = copy
    }

    return { configuration, secrets }
}

/** One-level merge for the object-valued choices a patch edits. */
function mergeConfiguration(
    base: SetupConfiguration,
    patch: SetupConfiguration
): SetupConfiguration {
    const merged: SetupConfiguration = { ...base, ...patch }
    for (const key of ['admin', 'database', 'swarm', 'remote'] as const) {
        if (!(key in patch)) continue
        const previous = isRecord(base[key]) ? base[key] : {}
        const next = isRecord(patch[key]) ? patch[key] : {}
        merged[key] = { ...previous, ...next }
    }
    return merged
}

function hashOf(configuration: SetupConfiguration): string {
    return createHash('sha256')
        .update(JSON.stringify(configuration))
        .digest('hex')
}

/** The journal stores JSON; read back as the narrower JSON value type. */
function configurationOf(run: SetupRunRow | null): SetupConfiguration {
    return (run?.configurationJson ?? {}) as SetupConfiguration
}

/** `undefined` from a partially-built row is the same as "never opened". */
function gateOpenedAtOf(run: SetupRunRow | null): string | null {
    return run?.gateOpenedAt ?? null
}

/**
 * The setup run engine: the ONLY caller of the gate/cluster/handover start
 * methods from the new contract.
 *
 * It owns status, phase, revision, operation and the journal. It does not
 * re-implement any of them: `SetupGateService` still persists and converges,
 * `HandoverOrchestratorService` still owns the ingress pipeline, and
 * `node_config.setupState` remains the durable boot projection.
 */
class SetupRunServiceImpl {
    private readonly logger = new Logger('SetupRunService')

    /** `commandId -> revision` for transport-level replay. */
    private readonly commands = new Map<string, number>()

    /** Plaintext secrets for THIS session only; never persisted. */
    private readonly secretValues = new Map<string, string>()
    private readonly providedSecrets = new Set<string>()

    constructor(
        private readonly runs: SetupRunRepositoryShape,
        private readonly phases: SetupPhase['Service'],
        private readonly gate: SetupGateService['Service'],
        private readonly handover: HandoverOrchestratorService['Service'],
        private readonly nodeConfig: LocalNodeConfig['Service'],
        private readonly snapshots: SetupSnapshotService['Service'],
        private readonly env: EnvService
    ) {}

    snapshot(): SetupSnapshot {
        this.reconcileSync()
        return this.snapshots.build()
    }

    draft(): {
        revision: number
        configuration: Record<string, unknown>
        secrets: string[]
    } {
        const run = this.latestSync()
        return {
            revision: run?.revision ?? 0,
            configuration: configurationOf(run),
            secrets: [...this.providedSecrets],
        }
    }

    health(): {
        status: 'ok' | 'degraded'
        protocolVersion: number
        setupState: string
    } {
        const node = this.nodeSync()
        return {
            status:
                this.phases.current().phase === 'failed' ? 'degraded' : 'ok',
            protocolVersion: PROTOCOL_VERSION,
            setupState: node?.setupState ?? 'not_started',
        }
    }

    destination(): SetupSnapshot['destination'] {
        return this.snapshots.build().destination
    }

    update(
        input: SetupConfigurationUpdateInput
    ): Effect.Effect<SetupSnapshot, SetupRunFailure> {
        return Effect.gen({ self: this }, function* () {
            const latest = yield* this.runs.latest()
            const split = splitSecrets(input.patch)

            for (const [field, value] of split.secrets) {
                this.secretValues.set(field, value)
                this.providedSecrets.add(field)
            }
            for (const secret of input.secrets) {
                this.providedSecrets.add(secret.field)
            }

            if (latest === null) {
                if (input.revision !== 1) {
                    return yield* Effect.fail(
                        new SetupRunConflict({
                            code: 'SETUP_REVISION_GAP',
                            reason: `The first update must be revision 1 (received ${String(input.revision)})`,
                        })
                    )
                }
                yield* this.runs.create({
                    runId: crypto.randomUUID(),
                    revision: 1,
                    status: 'draft',
                    configurationJson: split.configuration,
                    configurationHash: hashOf(split.configuration),
                    createdAt: now(),
                    updatedAt: now(),
                })
                this.remember(input.commandId, 1)
                return this.snapshot()
            }

            if (
                latest.status === 'applying' ||
                gateOpenedAtOf(latest) !== null ||
                latest.status === 'succeeded'
            ) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code:
                            latest.status === 'succeeded'
                                ? 'SETUP_ALREADY_COMPLETE'
                                : 'SETUP_PHASE_IMMUTABLE',
                        reason:
                            latest.status === 'succeeded'
                                ? 'Setup is already complete on this node'
                                : 'The choices are immutable once apply has started',
                    })
                )
            }

            const seen = this.commands.get(input.commandId)
            if (seen !== undefined) {
                // A transport retry of the SAME command is a no-op, not a
                // second revision.
                return this.snapshot()
            }

            if (latest.status === 'cancelled') {
                if (input.revision !== 1) {
                    return yield* Effect.fail(
                        new SetupRunConflict({
                            code: 'SETUP_REVISION_GAP',
                            reason: 'A new run starts again at revision 1',
                        })
                    )
                }
                yield* this.runs.create({
                    runId: crypto.randomUUID(),
                    revision: 1,
                    status: 'draft',
                    configurationJson: split.configuration,
                    configurationHash: hashOf(split.configuration),
                    createdAt: now(),
                    updatedAt: now(),
                })
                this.remember(input.commandId, 1)
                return this.snapshot()
            }

            const expected = latest.revision + 1
            if (input.revision < expected) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_REVISION_CONFLICT',
                        reason: `The update was computed against an older revision (current ${String(latest.revision)})`,
                    })
                )
            }
            if (input.revision > expected) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_REVISION_GAP',
                        reason: `Revision ${String(input.revision)} skips ${String(expected)}`,
                    })
                )
            }

            const configuration = mergeConfiguration(
                configurationOf(latest),
                split.configuration
            )
            yield* this.runs.update(latest.runId, {
                revision: input.revision,
                status: 'draft',
                configurationJson: configuration,
                configurationHash: hashOf(configuration),
            })
            this.remember(input.commandId, input.revision)
            return this.snapshot()
        })
    }

    validate(input: {
        revision: number
    }): Effect.Effect<SetupValidationView, SetupRunFailure> {
        return Effect.gen({ self: this }, function* () {
            const latest = yield* this.runs.latest()
            if (latest === null) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_NOT_READY',
                        reason: 'No setup run exists yet',
                    })
                )
            }
            if (input.revision < latest.revision) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_REVISION_CONFLICT',
                        reason: `The validation was computed against revision ${String(input.revision)}; the current revision is ${String(latest.revision)}`,
                    })
                )
            }
            if (input.revision > latest.revision) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_REVISION_GAP',
                        reason: `Revision ${String(input.revision)} does not exist yet`,
                    })
                )
            }

            const node = yield* this.nodeConfig.find()
            const result = validateSetupConfiguration(
                {
                    configuration: configurationOf(latest),
                    providedSecrets: this.providedSecrets,
                    node,
                },
                { requireSecrets: true }
            )
            const view: SetupValidationView = {
                revision: input.revision,
                valid: result.valid,
                issues: result.issues,
            }
            if (
                latest.status !== 'applying' &&
                gateOpenedAtOf(latest) === null
            ) {
                yield* this.runs.update(latest.runId, {
                    status: result.valid ? 'ready' : 'draft',
                })
            }
            return view
        })
    }

    apply(
        input: SetupApplyInput
    ): Effect.Effect<SetupSnapshot, SetupRunFailure> {
        return Effect.gen({ self: this }, function* () {
            const latest = yield* this.runs.latest()
            if (latest === null) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_NOT_READY',
                        reason: 'No setup draft exists; update first',
                    })
                )
            }

            // A replayed apply with the same operation id returns the run it
            // already started — never a second operation.
            if (latest.operationId === input.operationId) {
                return this.snapshot()
            }
            const existingOperation = yield* this.runs.findOperation(
                input.operationId
            )
            if (existingOperation !== null) {
                if (existingOperation.state === 'started') {
                    return yield* Effect.fail(
                        new SetupRunConflict({
                            code: 'SETUP_RUN_IN_FLIGHT',
                            reason: 'That operation is already running',
                        })
                    )
                }
                return this.snapshot()
            }

            if (latest.status === 'succeeded') {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_ALREADY_COMPLETE',
                        reason: 'Setup is already complete on this node',
                    })
                )
            }
            if (latest.status === 'applying') {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_RUN_IN_FLIGHT',
                        reason: 'Setup is already running on this node',
                    })
                )
            }
            if (gateOpenedAtOf(latest) !== null) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_PHASE_IMMUTABLE',
                        reason: 'Apply is irreversible once the gate has opened; retry instead',
                    })
                )
            }
            if (latest.status === 'cancelled') {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_NOT_READY',
                        reason: 'This run was cancelled; start a new draft first',
                    })
                )
            }
            if (input.revision < latest.revision) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_REVISION_CONFLICT',
                        reason: `Apply was computed against revision ${String(input.revision)}; the current revision is ${String(latest.revision)}`,
                    })
                )
            }
            if (input.revision > latest.revision) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_REVISION_GAP',
                        reason: `Revision ${String(input.revision)} does not exist yet`,
                    })
                )
            }

            const node = yield* this.nodeConfig.find()
            if (node?.setupState === 'setup_done') {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_ALREADY_COMPLETE',
                        reason: 'Setup is already complete on this node',
                    })
                )
            }
            if (
                node?.setupState === 'upgrade_pending' ||
                node?.setupState === 'upgrade_in_progress' ||
                node?.setupState === 'upgrade_failed'
            ) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_UPGRADE_REQUIRED',
                        reason: 'The upgrade flow owns this node until it finishes',
                    })
                )
            }

            const configuration = configurationOf(latest)
            const validation = validateSetupConfiguration(
                {
                    configuration,
                    providedSecrets: this.providedSecrets,
                    node,
                },
                { requireSecrets: true }
            )
            if (!validation.valid) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_VALIDATION_FAILED',
                        reason: 'The setup choices are not valid; fix the issues and validate again',
                        issues: validation.issues,
                    })
                )
            }

            const attempt = latest.attempt + 1
            const trigger = toSetupTriggerPayload(
                configuration,
                this.secretValues
            )
            const missingSecrets = requiredSecretIssue(trigger)
            if (missingSecrets !== null) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_SECRETS_REQUIRED',
                        reason: missingSecrets,
                    })
                )
            }

            yield* this.runs.update(latest.runId, {
                status: 'applying',
                phase: 'preflight',
                failedPhase: null,
                operationId: input.operationId,
                attempt,
                appliedRevision: input.revision,
                terminalType: null,
                terminalRevision: null,
                terminalMessage: null,
            })
            yield* this.runs.createOperation({
                operationId: input.operationId,
                runId: latest.runId,
                revision: input.revision,
                attempt,
                state: 'started',
                createdAt: now(),
                updatedAt: now(),
            })
            yield* this.seedSteps(latest)

            yield* Effect.tryPromise({
                try: () => this.gate.open(trigger),
                catch: (error: unknown) =>
                    new SetupRunDependency({
                        code: 'SETUP_GATE_FAILED',
                        reason: `The setup gate could not open: ${reasonOf(error)}`,
                    }),
            }).pipe(
                Effect.catch((failure) =>
                    Effect.gen({ self: this }, function* () {
                        yield* this.failRun(latest, 'preflight', failure.reason)
                        return yield* Effect.fail(failure)
                    })
                )
            )
            this.reconcileSync()
            return this.snapshot()
        })
    }

    retry(
        input: SetupRetryInput
    ): Effect.Effect<SetupSnapshot, SetupRunFailure> {
        return Effect.gen({ self: this }, function* () {
            const latest = yield* this.runs.latest()
            if (latest === null) {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_NOT_READY',
                        reason: 'No setup run exists to retry',
                    })
                )
            }
            if (latest.status === 'applying') {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_RUN_IN_FLIGHT',
                        reason: 'Setup is already running on this node',
                    })
                )
            }
            if (latest.status !== 'failed') {
                return yield* Effect.fail(
                    new SetupRunValidation({
                        code: 'SETUP_NOT_READY',
                        reason: 'Only a failed setup can be retried',
                    })
                )
            }

            const failedPhase =
                latest.failedPhase ??
                projectRunState(this.phases.current(), latest).phase ??
                'preflight'
            const attempt = latest.attempt + 1
            const operation = yield* this.runs.findOperation(input.operationId)
            if (
                operation !== null &&
                operation.state === 'started' &&
                operation.operationId !== latest.operationId
            ) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_RUN_IN_FLIGHT',
                        reason: 'That retry operation is already running',
                    })
                )
            }
            if (operation === null) {
                yield* this.runs.createOperation({
                    operationId: input.operationId,
                    runId: latest.runId,
                    revision: latest.revision,
                    attempt,
                    state: 'started',
                    createdAt: now(),
                    updatedAt: now(),
                })
            } else {
                yield* this.runs.updateOperation(input.operationId, {
                    attempt,
                    state: 'started',
                    error: null,
                })
            }

            yield* this.runs.update(latest.runId, {
                status: 'applying',
                phase: failedPhase,
                failedPhase: null,
                operationId: input.operationId,
                attempt,
                terminalType: null,
                terminalRevision: null,
                terminalMessage: null,
            })

            const trigger = toSetupTriggerPayload(
                configurationOf(latest),
                this.secretValues
            )
            const beforeGate =
                failedPhase === 'preflight' || failedPhase === 'clustering'
            if (beforeGate) {
                yield* Effect.tryPromise({
                    try: () => this.gate.open(trigger),
                    catch: (error: unknown) =>
                        new SetupRunDependency({
                            code: 'SETUP_GATE_FAILED',
                            reason: `The setup gate could not open: ${reasonOf(error)}`,
                        }),
                }).pipe(
                    Effect.catch((failure) =>
                        Effect.gen({ self: this }, function* () {
                            yield* this.failRun(
                                latest,
                                failedPhase,
                                failure.reason
                            )
                            return yield* Effect.fail(failure)
                        })
                    )
                )
            } else {
                this.phases.reset()
                this.handover.attempt()
            }

            this.reconcileSync()
            return this.snapshot()
        })
    }

    cancel(
        input: SetupCancelInput
    ): Effect.Effect<SetupSnapshot, SetupRunFailure> {
        return Effect.gen({ self: this }, function* () {
            const latest = yield* this.runs.latest()
            if (latest === null) return this.snapshot()
            if (latest.status === 'cancelled') return this.snapshot()
            if (latest.status === 'succeeded') {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_ALREADY_COMPLETE',
                        reason: 'Setup is already complete on this node',
                    })
                )
            }
            if (
                latest.status === 'applying' ||
                gateOpenedAtOf(latest) !== null
            ) {
                return yield* Effect.fail(
                    new SetupRunConflict({
                        code: 'SETUP_NOT_CANCELLABLE',
                        reason: 'Cancel is only allowed before the gate opens',
                    })
                )
            }

            yield* this.runs.update(latest.runId, {
                status: 'cancelled',
                phase: null,
                terminalType: 'cancelled',
                terminalRevision: latest.revision,
                terminalMessage: 'Cancelled before the gate opened',
                operationId: input.operationId ?? latest.operationId,
            })
            if (latest.operationId !== null) {
                yield* this.runs.updateOperation(latest.operationId, {
                    state: 'cancelled',
                    error: 'Cancelled before the gate opened',
                })
            }
            return this.snapshot()
        })
    }

    /** Mark a run that was interrupted by a process restart, on demand. */
    reconcile(): Effect.Effect<void> {
        return Effect.sync(() => {
            this.reconcileSync()
        })
    }

    /** Reconcile the journal with the live phase. Safe to call from sync code. */
    private reconcileSync(): void {
        try {
            const latest = this.latestSync()
            if (latest === null || latest.status === 'cancelled') return
            const phase = this.phases.current()
            const projection = projectRunState(phase, latest)
            const patch = this.patchFor(latest, projection, phase)
            if (Object.keys(patch).length > 0) {
                runSyncUnwrapped(this.runs.update(latest.runId, patch))
            }
            this.syncOperation(latest, projection.status)
        } catch (error: unknown) {
            this.logger.warn(
                `Could not reconcile the setup journal: ${reasonOf(error)}`
            )
        }
    }

    /**
     * Keep the operation row in step with the run's terminal.
     *
     * Without this a completed run left its operation `started` forever, so
     * `session.apply` would refuse the next operation as "in flight".
     */
    private syncOperation(
        run: SetupRunRow,
        status: ReturnType<typeof projectRunState>['status']
    ): void {
        if (run.operationId === null) return
        const operation = runSyncUnwrapped(
            this.runs.findOperation(run.operationId)
        )
        if (operation?.state !== 'started') return
        if (
            status !== 'succeeded' &&
            status !== 'failed' &&
            status !== 'cancelled'
        ) {
            return
        }
        runSyncUnwrapped(
            this.runs.updateOperation(run.operationId, {
                state: status,
                error:
                    status === 'failed'
                        ? (run.terminalMessage ?? this.phases.current().detail)
                        : null,
            })
        )
    }

    private patchFor(
        run: SetupRunRow,
        projection: ReturnType<typeof projectRunState>,
        phase: ReturnType<SetupPhase['Service']['current']>
    ): JournalPatch {
        const patch: JournalPatch = {}
        if (run.status !== projection.status) patch.status = projection.status
        if (run.phase !== projection.phase) patch.phase = projection.phase

        const gateOpen =
            phase.phase === 'launching' ||
            phase.phase === 'provisioning' ||
            phase.phase === 'handover' ||
            phase.phase === 'ready'
        if (gateOpen && gateOpenedAtOf(run) === null) {
            patch.gateOpenedAt = now()
        }

        if (projection.status === 'failed') {
            if (
                projection.phase !== null &&
                projection.phase !== 'withdrawn' &&
                run.failedPhase !== projection.phase
            ) {
                patch.failedPhase = projection.phase
            }
            if (run.terminalType !== 'failed') {
                patch.terminalType = 'failed'
                patch.terminalRevision = run.revision
            }
            if (
                phase.phase === 'failed' &&
                run.terminalMessage !== phase.detail
            ) {
                patch.terminalMessage = phase.detail
            }
        } else if (projection.status === 'succeeded') {
            if (run.terminalType !== 'succeeded') {
                patch.terminalType = 'succeeded'
                patch.terminalRevision = run.revision
            }
            if (run.appliedRevision !== run.revision) {
                patch.appliedRevision = run.revision
            }
        }
        return patch
    }

    /** Mark a failed run + its operation, without throwing a second time. */
    private failRun(
        run: SetupRunRow,
        phase: NonNullable<JournalPatch['failedPhase']>,
        reason: string
    ): Effect.Effect<void, LocalDatabaseError> {
        return Effect.gen({ self: this }, function* () {
            yield* this.runs.update(run.runId, {
                status: 'failed',
                phase,
                failedPhase: phase,
                terminalType: 'failed',
                terminalRevision: run.revision,
                terminalMessage: reason,
            })
            if (run.operationId !== null) {
                yield* this.runs.updateOperation(run.operationId, {
                    state: 'failed',
                    error: reason,
                })
            }
        })
    }

    private seedSteps(
        run: SetupRunRow
    ): Effect.Effect<void, LocalDatabaseError> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.runs.listSteps(run.runId)
            if (existing.length > 0) return
            const startsCluster = this.env.get('SETUP_MODE') === 'prod'
            let seq = 0
            for (const stepId of initialSteps(startsCluster)) {
                seq += 1
                yield* this.runs.upsertStep({
                    id: `${run.runId}:${stepId}`,
                    runId: run.runId,
                    stepId,
                    status: 'pending',
                    logs: [],
                    durationMs: null,
                    error: null,
                    seq,
                })
            }
        })
    }

    private remember(commandId: string, revision: number): void {
        this.commands.set(commandId, revision)
        if (this.commands.size <= COMMAND_MEMORY) return
        const oldest = this.commands.keys().next().value
        if (typeof oldest === 'string') this.commands.delete(oldest)
    }

    private latestSync(): SetupRunRow | null {
        return runSyncUnwrapped(this.runs.latest())
    }

    private nodeSync(): NodeConfigRow | null {
        return runSyncUnwrapped(this.nodeConfig.find())
    }
}

function requiredSecretIssue(trigger: Record<string, unknown>): string | null {
    if (trigger.strategy === 'local' && text(trigger.password) === null) {
        return 'The administrator password was not provided'
    }
    if (trigger.strategy === 'remote' && text(trigger.token) === null) {
        return 'The fleet join token was not provided'
    }
    return null
}

/** The setup run journal and its state rules. */
export class SetupRunService extends Context.Service<
    SetupRunService,
    SetupRunShape
>()('orchestrator/SetupRunService') {
    static readonly live = SetupRunServiceImpl
}
