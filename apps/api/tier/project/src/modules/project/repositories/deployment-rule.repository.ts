import { Context, Effect } from 'effect'

import type {
    DeploymentRule,
    DeploymentRuleCreateInput,
    DeploymentRuleUpdateInput,
} from '@deployer/contracts-entities'
import { fleetInternalContract } from '@deployer/fleet-contracts'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    fleetInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

type DeploymentRuleRow = Omit<
    DeploymentRule,
    | 'createdAt'
    | 'updatedAt'
    | 'event'
    | 'action'
    | 'triggerState'
    | 'pathConditions'
> & {
    event: string
    action: string
    triggerState: DeploymentRule['triggerState'] | null
    pathConditions: {
        include?: string[]
        exclude?: string[]
        requireAll?: boolean
    } | null
    createdAt: Date
    updatedAt: Date
}

function asStorageFailure<A, E>(
    effect: Effect.Effect<A, E | StorageFailure>
): Effect.Effect<A, StorageFailure> {
    return Effect.mapError(effect, (cause) =>
        cause instanceof StorageFailure ? cause : new StorageFailure({ cause })
    )
}

function findDeploymentRuleRow(
    peerReads: PeerReads | undefined,
    ruleId: string
) {
    return Effect.gen(function* () {
        const peer = yield* requirePeerReads(peerReads)
        const { rules } = yield* asStorageFailure(
            peer.call('fleet', fleetInternalReadsContract, (client) =>
                client.deploymentRulesByIds({ ids: [ruleId] })
            )
        )
        return rules.find((row) => row.id === ruleId) ?? null
    })
}

function transformDeploymentRule(row: DeploymentRuleRow): DeploymentRule {
    const conditions = row.pathConditions
    return {
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        description: row.description,
        priority: row.priority,
        isActive: row.isActive,
        // The column is free text; every writer validates the contract enum
        // before insert, and the rule matcher only knows these values.
        event: row.event as DeploymentRule['event'],
        branchPattern: row.branchPattern,
        tagPattern: row.tagPattern,
        releasePattern: row.releasePattern ?? null,
        schedule: row.schedule ?? null,
        triggerState: row.triggerState ?? {
            lastMatchedAt: null,
            lastMatchedRef: null,
            lastDeploymentId: null,
            lastOutcome: null,
        },
        pathConditions: conditions
            ? {
                  include: conditions.include ?? [],
                  exclude: conditions.exclude ?? [],
                  requireAll: conditions.requireAll ?? false,
              }
            : null,
        customCondition: row.customCondition,
        action: row.action as DeploymentRule['action'],
        deploymentStrategy: row.deploymentStrategy,
        customStrategyScript: row.customStrategyScript,
        bypassCache: row.bypassCache,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * The project-facing view of `github_deployment_rules`.
 *
 * The table belongs to fleet and is reached through its internal contract,
 * so this store is the project service's SCOPED wrapper: every read, update and
 * delete proves the row belongs to the caller's project before using it.
 */
export class DeploymentRuleStoreImpl {
    constructor(private readonly peer?: PeerReads) {}

    findByProject(projectId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { rules } = yield* asStorageFailure(
                peer.call('fleet', fleetInternalReadsContract, (client) =>
                    client.deploymentRulesByProject({ projectId })
                )
            )
            return rules.map(transformDeploymentRule)
        })
    }

    findById(projectId: string, ruleId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const row = yield* findDeploymentRuleRow(peerReads, ruleId)
            return row?.projectId === projectId
                ? transformDeploymentRule(row)
                : null
        })
    }

    create(projectId: string, data: DeploymentRuleCreateInput) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { rule } = yield* asStorageFailure(
                peer.call('fleet', fleetInternalContract, (client) =>
                    client.createDeploymentRule({
                        projectId,
                        name: data.name,
                        description: data.description ?? null,
                        priority: data.priority ?? 0,
                        isActive: data.isActive ?? true,
                        event: data.event,
                        branchPattern: data.branchPattern ?? null,
                        tagPattern: data.tagPattern ?? null,
                        releasePattern: data.releasePattern ?? null,
                        schedule: data.schedule ?? null,
                        pathConditions: data.pathConditions ?? null,
                        customCondition: data.customCondition ?? null,
                        action: data.action,
                        deploymentStrategy: data.deploymentStrategy ?? null,
                        customStrategyScript: data.customStrategyScript ?? null,
                        bypassCache: data.bypassCache ?? false,
                    })
                )
            )
            return transformDeploymentRule(rule)
        })
    }

    update(projectId: string, ruleId: string, data: DeploymentRuleUpdateInput) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const existing = yield* findDeploymentRuleRow(peerReads, ruleId)
            if (existing?.projectId !== projectId) {
                return null
            }
            const peer = yield* requirePeerReads(peerReads)
            const patch = Object.fromEntries(
                Object.entries(data as Record<string, unknown>).filter(
                    ([, value]) => value !== undefined
                )
            ) as typeof data
            const { rule } = yield* asStorageFailure(
                peer.call('fleet', fleetInternalContract, (client) =>
                    client.updateDeploymentRule({ projectId, ruleId, patch })
                )
            )
            return rule ? transformDeploymentRule(rule) : null
        })
    }

    delete(projectId: string, ruleId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const existing = yield* findDeploymentRuleRow(peerReads, ruleId)
            if (existing?.projectId !== projectId) {
                return false
            }
            const peer = yield* requirePeerReads(peerReads)
            const { deleted } = yield* asStorageFailure(
                peer.call('fleet', fleetInternalContract, (client) =>
                    client.deleteDeploymentRule({ projectId, ruleId })
                )
            )
            return deleted
        })
    }
}

export type DeploymentRuleStoreShape = DeploymentRuleStoreImpl

/** Effect key = NestJS token. */
export class DeploymentRuleStore extends Context.Service<
    DeploymentRuleStore,
    DeploymentRuleStoreShape
>()('project/DeploymentRuleStore') {
    static readonly live: DeploymentRuleStoreShape =
        new DeploymentRuleStoreImpl()
}
