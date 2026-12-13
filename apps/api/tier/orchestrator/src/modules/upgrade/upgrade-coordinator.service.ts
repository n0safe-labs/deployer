import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import { nodeDoorFromEnv } from '@deployer/mesh-client'
import {
    ensureNodeAgentContainer,
    isNodeAgentSwarmMode,
    NodeAgentEngineAdapter,
} from '@deployer/node-agent-container'
import type { NodeConfigRow } from '@deployer/node-state'
import {
    orchestratorUpgradePlanContract,
    orchestratorUpgradeStatusSchema,
} from '@deployer/orchestrator-contracts'
import type { OrchestratorServices } from '@deployer/orchestrator-contracts'
import { EnvService } from '@deployer/shared/config/env/env.module'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { OrchestratorService } from '../orchestrator/orchestrator.service'
import { PlatformServicesService } from '../orchestrator/platform-services.service'
import { ProvisioningService } from '../provisioning/provisioning/provisioning.service'

import {
    UpgradeConflict,
    UpgradeInternal,
    UpgradeValidation,
    upgradeReason,
    type UpgradeFailure,
} from './upgrade.errors'
import { UpgradeRepository, type UpgradeRunRow } from './upgrade.repository'

import type { z } from 'zod/v4'

type OrchestratorUpgradePlan = z.output<typeof orchestratorUpgradePlanContract>
type OrchestratorUpgradeStatus = z.output<
    typeof orchestratorUpgradeStatusSchema
>

export type UpgradePlanInput = {
    readonly targetVersion?: string
    readonly imageSource?: 'registry' | 'local-build'
    readonly images?: readonly { readonly key: string; readonly ref: string }[]
    readonly currentVersion?: string | null
}

export type UpgradeCoordinatorShape = {
    readonly plan: (
        input: UpgradePlanInput
    ) => Effect.Effect<OrchestratorUpgradePlan, UpgradeFailure>
    readonly begin: (input: {
        readonly planId: string
        readonly backupVerified?: boolean
    }) => Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure>
    readonly apply: (input: {
        readonly operationId: string
    }) => Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure>
    readonly status: () => Effect.Effect<
        OrchestratorUpgradeStatus,
        UpgradeFailure
    >
    readonly rollback: (input: {
        readonly operationId: string
    }) => Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure>
}

/** The names the tier must report running before an upgrade is called successful. */
const TIER_SERVICES = [
    'bff',
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
] as const

const HEALTH_POLL_MS = 2_000
const HEALTH_TIMEOUT_MS = 180_000

const planOf = (row: UpgradeRunRow): OrchestratorUpgradePlan => ({
    planId: row.planId,
    currentVersion: row.currentVersion,
    targetVersion: row.targetVersion,
    imageSource: row.imageSource,
    images: row.imagesJson,
})

const statusOf = (
    row: UpgradeRunRow,
    fallbackCurrentVersion: string | null
): OrchestratorUpgradeStatus => ({
    status: row.status,
    currentVersion: row.currentVersion ?? fallbackCurrentVersion,
    targetVersion: row.targetVersion,
    operationId: row.operationId,
    detail: row.detail,
})

class UpgradeCoordinatorImpl implements UpgradeCoordinatorShape {
    constructor(
        private readonly repository: UpgradeRepository['Service'],
        private readonly nodeConfig: LocalNodeConfig['Service'],
        private readonly env: EnvService,
        private readonly docker: DockerEngineShape,
        private readonly orchestrator: OrchestratorService['Service'],
        private readonly provisioning: ProvisioningService['Service'],
        private readonly platform: PlatformServicesService['Service']
    ) {}

    plan(
        input: UpgradePlanInput
    ): Effect.Effect<OrchestratorUpgradePlan, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const targetVersion =
                input.targetVersion ??
                this.env.get('DEPLOYER_RELEASE_VERSION') ??
                null
            if (targetVersion === null || targetVersion.length === 0) {
                return yield* Effect.fail(
                    new UpgradeValidation({
                        code: 'UPGRADE_TARGET_UNKNOWN',
                        reason: 'No target version: pass --version or set DEPLOYER_RELEASE_VERSION.',
                    })
                )
            }

            const imageSource =
                input.imageSource ??
                (this.env.get('DEPLOYER_IMAGE_SOURCE') === 'local-build'
                    ? 'local-build'
                    : 'registry')
            const currentVersion =
                input.currentVersion !== undefined
                    ? input.currentVersion
                    : (this.env.get('DEPLOYER_VERSION') ?? null)

            const row = yield* this.repository.create({
                planId: `upgrade-${randomUUID()}`,
                operationId: null,
                status: 'planned',
                currentVersion,
                targetVersion,
                imageSource,
                imagesJson: [...(input.images ?? [])],
                detail: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            })

            return planOf(row)
        }).pipe(Effect.withSpan('orchestrator.upgrade.plan'))
    }

    begin(input: {
        readonly planId: string
        readonly backupVerified?: boolean
    }): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.repository.find(input.planId)
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeConflict({
                        code: 'UPGRADE_PLAN_NOT_FOUND',
                        reason: `No upgrade plan '${input.planId}'. Resolve a release first.`,
                    })
                )
            }

            // Retried begin joins the same operation; an operation that already
            // failed is the one case that may be started again.
            if (
                existing.operationId !== null &&
                existing.status !== 'failed' &&
                existing.status !== 'rolled_back'
            ) {
                return statusOf(existing, null)
            }

            const updated = yield* this.repository.update(existing.planId, {
                operationId: `upgrade-op-${randomUUID()}`,
                status:
                    input.backupVerified === true
                        ? 'backup_verified'
                        : 'planned',
                detail: null,
            })
            const row = updated ?? existing

            yield* this.writeSetupState('upgrade_in_progress')
            return statusOf(row, null)
        }).pipe(Effect.withSpan('orchestrator.upgrade.begin'))
    }

    apply(input: {
        readonly operationId: string
    }): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.repository.findByOperation(
                input.operationId
            )
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeConflict({
                        code: 'UPGRADE_OPERATION_NOT_FOUND',
                        reason: `No upgrade operation '${input.operationId}'.`,
                    })
                )
            }
            if (existing.status === 'succeeded') {
                return statusOf(existing, null)
            }

            // The CLI replaced the orchestrator image under a hold. A process
            // still advertising the old version means the replacement did not
            // take effect, and rolling the tier now would mix two releases.
            const runningVersion = this.env.get('DEPLOYER_RELEASE_VERSION')
            if (
                runningVersion !== undefined &&
                runningVersion !== existing.targetVersion
            ) {
                return yield* this.fail(
                    existing,
                    'UPGRADE_ORCHESTRATOR_VERSION_MISMATCH',
                    `This orchestrator runs '${runningVersion}', not the planned '${existing.targetVersion}'.`
                )
            }

            const replaced = yield* this.repository.update(existing.planId, {
                status: 'orchestrator_replaced',
                detail: 'The orchestrator is running the target release.',
            })
            const afterReplace = replaced ?? existing

            // Every image must already be on the engine; pulling inside the
            // request would make a missing artifact look like a slow roll.
            const missing = yield* this.missingImages(existing)
            if (missing.length > 0) {
                return yield* this.fail(
                    afterReplace,
                    'UPGRADE_IMAGE_MISSING',
                    `Images are not present on this node: ${missing.join(', ')}.`
                )
            }

            yield* this.repository.update(existing.planId, {
                status: 'tier_rolling',
                detail: 'Converging the tier onto the target images.',
            })

            // Swarm schedules the tier itself; a Compose-owned tier is rolled
            // by the CLI with the same env, so only Swarm needs the provisioner.
            const { mode } = yield* this.orchestrator.status()
            if (mode === 'swarm') {
                const provisioned = yield* Effect.match(
                    this.provisioning.provision(null),
                    {
                        onFailure: (error) => ({
                            ok: false as const,
                            reason: upgradeReason(error),
                        }),
                        onSuccess: () => ({ ok: true as const }),
                    }
                )
                if (!provisioned.ok) {
                    return yield* this.fail(
                        afterReplace,
                        'UPGRADE_TIER_FAILED',
                        `The tier did not converge: ${provisioned.reason}`
                    )
                }
            }

            const healthy = yield* this.waitForTier()
            if (!healthy.ok) {
                return yield* this.fail(
                    afterReplace,
                    'UPGRADE_TIER_UNHEALTHY',
                    healthy.reason
                )
            }

            yield* this.repository.update(existing.planId, {
                status: 'agent_rolling',
                detail: 'The tier is healthy; rolling the node agent.',
            })

            const agent = yield* this.rollAgent()
            if (!agent.ok) {
                return yield* this.fail(
                    afterReplace,
                    'UPGRADE_AGENT_FAILED',
                    agent.reason
                )
            }

            const stamped = yield* this.stampUpgraded(existing.targetVersion)
            if (!stamped) {
                return yield* this.fail(
                    afterReplace,
                    'UPGRADE_STAMP_FAILED',
                    'The tier is healthy but node_config could not record the upgrade.'
                )
            }

            const succeeded = yield* this.repository.update(existing.planId, {
                status: 'succeeded',
                detail: `Upgrade to ${existing.targetVersion} completed.`,
            })
            return statusOf(succeeded ?? afterReplace, null)
        }).pipe(Effect.withSpan('orchestrator.upgrade.apply'))
    }

    status(): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.repository.latest()
            if (row === null) {
                return {
                    status: 'idle' as const,
                    currentVersion: this.env.get('DEPLOYER_VERSION') ?? null,
                    targetVersion: null,
                    operationId: null,
                    detail: null,
                }
            }
            return statusOf(row, this.env.get('DEPLOYER_VERSION') ?? null)
        }).pipe(Effect.withSpan('orchestrator.upgrade.status'))
    }

    rollback(input: {
        readonly operationId: string
    }): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.repository.findByOperation(
                input.operationId
            )
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeConflict({
                        code: 'UPGRADE_OPERATION_NOT_FOUND',
                        reason: `No upgrade operation '${input.operationId}'.`,
                    })
                )
            }

            const rolledBack = yield* this.repository.update(existing.planId, {
                status: 'rolled_back',
                detail: `Restored the previous images for ${existing.targetVersion}.`,
            })

            // The orchestrator is the previous image now, so its env names the
            // previous tier images; converge them back before declaring health.
            const restored = yield* Effect.match(
                this.provisioning.provision(null),
                {
                    onFailure: (error) => ({
                        ok: false as const,
                        reason: upgradeReason(error),
                    }),
                    onSuccess: () => ({ ok: true as const }),
                }
            )
            yield* this.writeSetupState('setup_done')
            const detail = restored.ok
                ? `Restored the previous images for ${existing.targetVersion}.`
                : `Restored the previous orchestrator, but the tier did not reconverge: ${restored.reason}`

            return statusOf(
                (yield* this.repository.update(existing.planId, { detail })) ??
                    rolledBack ??
                    existing,
                null
            )
        }).pipe(Effect.withSpan('orchestrator.upgrade.rollback'))
    }

    private missingImages(
        row: UpgradeRunRow
    ): Effect.Effect<string[], UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const missing: string[] = []
            for (const image of row.imagesJson) {
                const present = yield* this.docker.images
                    .exists(image.ref)
                    .pipe(Effect.catch(() => Effect.succeed(false)))
                if (!present) missing.push(image.ref)
            }
            return missing
        })
    }

    /**
     * Poll the engine this orchestrator mounts until every tier service reports
     * its desired replicas running. A source that did not answer is not health.
     */
    private waitForTier(): Effect.Effect<
        { readonly ok: true } | { readonly ok: false; readonly reason: string },
        UpgradeFailure
    > {
        return Effect.gen({ self: this }, function* () {
            const { mode } = yield* this.orchestrator.status()
            const deadline = Date.now() + HEALTH_TIMEOUT_MS

            let lastReason =
                'The tier did not report health before the timeout.'
            while (Date.now() < deadline) {
                const services = yield* this.platform.read(mode)
                const verdict = tierVerdict(services)
                if (verdict.ok) return verdict
                lastReason = verdict.reason
                yield* Effect.sleep(HEALTH_POLL_MS)
            }
            return { ok: false as const, reason: lastReason }
        })
    }

    private fail(
        row: UpgradeRunRow,
        code: string,
        reason: string
    ): Effect.Effect<OrchestratorUpgradeStatus, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            yield* this.repository.update(row.planId, {
                status: 'failed',
                detail: `${code}: ${reason}`,
            })
            yield* this.writeSetupState('upgrade_failed').pipe(
                Effect.catch(() => Effect.void)
            )
            return {
                status: 'failed' as const,
                currentVersion: row.currentVersion,
                targetVersion: row.targetVersion,
                operationId: row.operationId,
                detail: `${code}: ${reason}`,
            }
        })
    }

    /**
     * The agent is Swarm-managed or a host container. In Swarm mode the task
     * already carries the new image, so the gate is its node door; the host
     * container is converged by the agent package, which replaces it only when
     * the image or spec actually differs.
     */
    private rollAgent(): Effect.Effect<
        { readonly ok: true } | { readonly ok: false; readonly reason: string },
        UpgradeFailure
    > {
        return Effect.gen({ self: this }, function* () {
            if (isNodeAgentSwarmMode(this.env.get('NODE_AGENT_SWARM_MODE'))) {
                const status = yield* Effect.promise(() =>
                    nodeDoorFromEnv(this.env).status()
                )
                return status === null
                    ? {
                          ok: false as const,
                          reason: 'The Swarm-managed node agent did not answer its node door after the roll.',
                      }
                    : { ok: true as const }
            }

            const image = this.env.get('NODE_AGENT_IMAGE')
            if (image.length === 0) return { ok: true as const }

            const outcome = yield* Effect.match(
                Effect.tryPromise({
                    try: () =>
                        ensureNodeAgentContainer(
                            new NodeAgentEngineAdapter(this.docker),
                            { image }
                        ),
                    catch: upgradeReason,
                }),
                {
                    onFailure: (reason) => ({
                        ok: false as const,
                        reason: `The node agent did not roll: ${reason}`,
                    }),
                    onSuccess: () => ({ ok: true as const }),
                }
            )
            return outcome
        })
    }

    private stampUpgraded(
        targetVersion: string
    ): Effect.Effect<boolean, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.nodeConfig
                .find()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (existing === null) {
                return false
            }
            const written = yield* this.nodeConfig
                .upsert({
                    ...withoutId(existing),
                    setupState: 'setup_done',
                    upgradedAtVersion: targetVersion,
                })
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (row) => row,
                    })
                )
            return written !== null
        })
    }

    private writeSetupState(
        setupState: 'setup_done' | 'upgrade_in_progress' | 'upgrade_failed'
    ): Effect.Effect<void, UpgradeFailure> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.nodeConfig
                .find()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (existing === null) {
                return yield* Effect.fail(
                    new UpgradeInternal({
                        code: 'UPGRADE_NODE_CONFIG_MISSING',
                        reason: 'node_config has no row; the node was never configured.',
                    })
                )
            }
            yield* this.nodeConfig
                .upsert({ ...withoutId(existing), setupState })
                .pipe(
                    Effect.mapError(
                        (error) =>
                            new UpgradeInternal({
                                code: 'UPGRADE_NODE_CONFIG_WRITE_FAILED',
                                reason: upgradeReason(error),
                            })
                    )
                )
        })
    }
}

/** The row's id is generated by the table; upsert takes the rest. */
function withoutId(row: NodeConfigRow): Omit<NodeConfigRow, 'id'> {
    const { id: _id, ...rest } = row
    return rest
}

function tierVerdict(
    services: OrchestratorServices
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    if (services.notChecked.length > 0) {
        return {
            ok: false,
            reason: `The engine or swarm did not answer (${services.notChecked.join(', ')}).`,
        }
    }
    for (const name of TIER_SERVICES) {
        const service = services.services.find((entry) => entry.name === name)
        if (service === undefined) {
            return {
                ok: false,
                reason: `Service '${name}' is not in the catalog.`,
            }
        }
        if (services.mode === 'swarm') {
            const desired = service.desiredReplicas ?? 0
            const running = service.runningReplicas ?? 0
            if (desired === 0 || running < desired) {
                return {
                    ok: false,
                    reason: `Service '${name}' has ${String(running)}/${String(desired)} replicas.`,
                }
            }
            continue
        }
        const running = service.processes.filter(
            (process) =>
                process.state === 'running' && process.health !== 'unhealthy'
        )
        if (running.length === 0) {
            return {
                ok: false,
                reason: `Service '${name}' has no running replica.`,
            }
        }
    }
    return { ok: true }
}

export class UpgradeCoordinator extends Context.Service<
    UpgradeCoordinator,
    UpgradeCoordinatorShape
>()('orchestrator/UpgradeCoordinator') {
    static readonly live = UpgradeCoordinatorImpl
}
