import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Effect, Option, Result } from 'effect'

import { AuditUnavailableError } from '@deployer/effect-unix'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeAuditCreateCheckpointContract,
    runtimeAuditExportContract,
    runtimeAuditListCheckpointsContract,
    runtimeAuditRetentionApplyContract,
    runtimeAuditRetentionStatsContract,
    runtimeAuditVerifyContract,
} from '@deployer/node-agent-contracts/node/runtime-audit'

import { requireNodeDoor } from '../../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../../core/orpc/serve'
import { MeshLocalOnly } from '../../mesh/mesh.errors'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeAuditService } from '../services/runtime-audit.service'

/**
 * The id governance calls address this node by: the configured platform
 * node id when setup assigned one (the id persisted placement resolves to),
 * else the agent's own mesh id for unconfigured/local single-node agents.
 */
const localNodeId = () =>
    Effect.gen(function* () {
        const identity = yield* NodeIdentity
        const nodeState = yield* Effect.serviceOption(NodeState)
        if (Option.isNone(nodeState)) return identity.nodeId
        const state = yield* Effect.result(nodeState.value.state())
        if (Result.isFailure(state)) return identity.nodeId
        const configured = state.success.config?.nodeId
        return typeof configured === 'string' && configured.length > 0
            ? configured
            : identity.nodeId
    })

function requireAdminDoor(
    context: unknown
): Effect.Effect<void, MeshLocalOnly> {
    return Effect.gen(function* () {
        yield* requireNodeDoor(context)
        if ((context as { readonly door?: string }).door === 'service') {
            return yield* Effect.fail(new MeshLocalOnly({}))
        }
    })
}

function mapAuditFailure(
    _error: AuditUnavailableError
): ORPCError<'FAILED_DEPENDENCY', unknown> {
    return new ORPCError('FAILED_DEPENDENCY', {
        message: 'Runtime audit store is unavailable',
        data: {
            statusCode: 424,
            code: 'FAILED_DEPENDENCY',
            message: 'Runtime audit store is unavailable',
            orpcCode: 'FAILED_DEPENDENCY',
        },
    })
}

/**
 * Admin-door runtime audit governance.
 *
 * `door: 'node'` serves it locally; because it is intentionally absent from
 * `SERVICE_DOOR_PROCEDURES`, only the admin socket carries it. `requireAdminDoor`
 * refuses peer, network and service-door callers.
 */
@Controller()
export class RuntimeAuditAdminController extends MeshController {
    static readonly procedures = declareProcedures({
        verify: {
            door: 'node',
            group: 'runtimeAudit',
            key: 'verify',
            contract: runtimeAuditVerifyContract,
        },
        createCheckpoint: {
            door: 'node',
            group: 'runtimeAudit',
            key: 'createCheckpoint',
            contract: runtimeAuditCreateCheckpointContract,
        },
        listCheckpoints: {
            door: 'node',
            group: 'runtimeAudit',
            key: 'listCheckpoints',
            contract: runtimeAuditListCheckpointsContract,
        },
        exportJsonl: {
            door: 'node',
            group: 'runtimeAudit',
            key: 'exportJsonl',
            contract: runtimeAuditExportContract,
        },
        retentionStats: {
            door: 'node',
            group: 'runtimeAudit',
            key: 'retentionStats',
            contract: runtimeAuditRetentionStatsContract,
        },
        applyRetention: {
            door: 'node',
            group: 'runtimeAudit',
            key: 'applyRetention',
            contract: runtimeAuditRetentionApplyContract,
        },
    })

    verify() {
        return procedure(runtimeAuditVerifyContract).effect(function* ({
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const nodeId = yield* localNodeId()
                    const audit = yield* RuntimeAuditService
                    const report = yield* audit
                        .verify()
                        .pipe(Effect.mapError(mapAuditFailure))
                    return {
                        nodeId,
                        ok: report.ok,
                        checked: report.checked,
                        headSeq: report.headSeq,
                        headHash: report.headHash,
                        firstBroken: report.firstBroken ?? null,
                    }
                })
            )
        })
    }

    createCheckpoint() {
        return procedure(runtimeAuditCreateCheckpointContract).effect(
            function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireAdminDoor(context)
                        const nodeId = yield* localNodeId()
                        const audit = yield* RuntimeAuditService
                        const checkpoint = yield* audit
                            .checkpoint()
                            .pipe(Effect.mapError(mapAuditFailure))
                        return { nodeId, checkpoint }
                    })
                )
            }
        )
    }

    listCheckpoints() {
        return procedure(runtimeAuditListCheckpointsContract).effect(
            function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireAdminDoor(context)
                        const nodeId = yield* localNodeId()
                        const audit = yield* RuntimeAuditService
                        const checkpoints = yield* audit
                            .checkpoints()
                            .pipe(Effect.mapError(mapAuditFailure))
                        return {
                            nodeId,
                            checkpoints: [...checkpoints],
                        }
                    })
                )
            }
        )
    }

    exportJsonl() {
        return procedure(runtimeAuditExportContract).effect(function* ({
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const nodeId = yield* localNodeId()
                    const audit = yield* RuntimeAuditService
                    const document = yield* audit
                        .exportDocument()
                        .pipe(Effect.mapError(mapAuditFailure))
                    return {
                        nodeId,
                        jsonl: document.jsonl,
                        contentHash: document.contentHash,
                        eventCount: document.eventCount,
                        firstSeq: document.firstSeq,
                        lastSeq: document.lastSeq,
                    }
                })
            )
        })
    }

    retentionStats() {
        return procedure(runtimeAuditRetentionStatsContract).effect(function* ({
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const nodeId = yield* localNodeId()
                    const audit = yield* RuntimeAuditService
                    const stats = yield* audit
                        .retentionStats()
                        .pipe(Effect.mapError(mapAuditFailure))
                    return { nodeId, ...stats }
                })
            )
        })
    }

    applyRetention() {
        return procedure(runtimeAuditRetentionApplyContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const nodeId = yield* localNodeId()
                    const audit = yield* RuntimeAuditService
                    const result = yield* audit
                        .applyRetention({
                            maxAgeMs: input.maxAgeMs ?? null,
                            maxEvents: input.maxEvents ?? null,
                            maxBytes: input.maxBytes ?? null,
                            dryRun: input.dryRun === true,
                        })
                        .pipe(Effect.mapError(mapAuditFailure))
                    return {
                        nodeId,
                        ok: result.ok,
                        pruned: result.pruned,
                        prunedThroughSeq: result.prunedThroughSeq,
                        retained: result.retained,
                        reason: result.reason ?? null,
                    }
                })
            )
        })
    }
}
