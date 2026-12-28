import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type {
    ReleaseSetInput,
    ReleaseSetList,
    ReleaseSetListQuery,
    ReleaseSetRollbackResult,
} from '@deployer/bff-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import {
    toReleaseSet,
    toReleaseSetRollback,
    toReleaseSetSummary,
    type ReleaseSetRollbackFailure,
    type ReleaseSetRolledBack,
} from '../release-set-mappers/release-set-mappers'
import { ReleasesClientsPort } from '../releases.clients.port'

/** The runtime's own ceiling on a set; the contract rejects a longer list too. */
const MAX_SET_SERVICES = 50

/** How many sets one filtered read scans before it slices the page. */
const SET_SCAN_LIMIT = 100

/** Concurrent set reads while narrowing a filtered list to one service. */
const SET_READ_CONCURRENCY = 4

/** The recent successes of a service+environment a rollback target is chosen from. */
const TARGET_WINDOW = 20

/**
 * The rollback deployment's state, in the contract's vocabulary.
 *
 * The runtime reports `success` for a completed deployment; the rollback result
 * speaks `succeeded` so the console never has to know two vocabularies. An
 * unknown/absent state is `queued`, never `succeeded`.
 */
function rollbackEntryStatus(
    status: string | undefined
): NonNullable<ReleaseSetRolledBack['status']> {
    switch (status) {
        case 'success':
            return 'succeeded'
        case 'failed':
        case 'cancelled':
            return 'failed'
        case 'awaiting_approval':
            return 'awaiting_approval'
        case 'queued':
        case 'pending':
            return 'queued'
        case 'building':
        case 'deploying':
            return 'running'
        default:
            return 'queued'
    }
}

/**
 * The caller asked for a release set the BFF cannot build or restore.
 *
 * `validation`, because the request itself is what is refused (a group with no
 * services, a member that is not a successful release); a set the runtime does
 * not know stays the runtime's own 404, forwarded untouched.
 */
export class ReleaseSetInvalidError extends domainError(
    'ReleaseSetInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** A typed error's sentence, without leaking an internal tag into the result. */
function reasonOf(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const candidate = error as {
            message?: unknown
            publicMessage?: unknown
        }
        if (typeof candidate.publicMessage === 'function') {
            const message = (candidate.publicMessage as () => unknown)()
            if (typeof message === 'string' && message !== '') return message
        }
        if (typeof candidate.message === 'string' && candidate.message !== '') {
            return candidate.message
        }
    }
    return 'The runtime refused to roll the release back.'
}

class ReleaseSetServiceImpl {
    /**
     * Start one release of several services, as a set the runtime releases in waves.
     *
     * A group is expanded here because the runtime has no groups: the project tree
     * owns them, and the set the runtime receives names ids. Refusals are the
     * runtime's (project role, environment, an already-running set), forwarded
     * unchanged.
     */
    create(input: ReleaseSetInput) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.bindEffect('runtime', deploymentContract)

            let serviceIds = input.serviceIds
            if (serviceIds === undefined) {
                const groupId = input.groupId
                if (groupId === undefined) {
                    return yield* new ReleaseSetInvalidError({
                        reason: 'Name either serviceIds or groupId, not both.',
                    })
                }
                const projects = yield* ProjectReadsPort
                const tree = yield* projects.effect.group.tree({})
                serviceIds = tree.services
                    .filter((service) => service.groupId === groupId)
                    .map((service) => service.id)
                if (serviceIds.length === 0) {
                    return yield* new ReleaseSetInvalidError({
                        reason: 'That group has no services to release, or it does not exist.',
                    })
                }
                if (serviceIds.length > MAX_SET_SERVICES) {
                    return yield* new ReleaseSetInvalidError({
                        reason: `A release set can name at most ${String(MAX_SET_SERVICES)} services; that group has ${String(serviceIds.length)}.`,
                    })
                }
            }

            const set = yield* deployments.createReleaseSet({
                serviceIds,
                environment: input.environment,
                ...(input.environmentId === undefined
                    ? {}
                    : { environmentId: input.environmentId }),
                ...(input.idempotencyKey === undefined
                    ? {}
                    : { idempotencyKey: input.idempotencyKey }),
            })
            return toReleaseSet(set)
        })
    }

    /**
     * One set with its waves and members.
     *
     * Nothing is enriched here: the runtime's answer already carries every field
     * the screen renders, so there is no second source that could be missing.
     */
    get(releaseSetId: string) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.bindEffect('runtime', deploymentContract)
            const set = yield* deployments.getReleaseSet({
                params: { releaseSetId },
            })
            return toReleaseSet(set)
        })
    }

    /**
     * The set ledger, newest first, with an optional environment filter.
     *
     * The runtime lists sets, not their members, so a `serviceId` filter is
     * applied here: the page's sets are read (bounded by `SET_SCAN_LIMIT`) and
     * kept when a member names the service. A set that cannot be read is left
     * out and named `runtime` in `notChecked`, because its membership is
     * unknown rather than empty.
     */
    list(query: ReleaseSetListQuery) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.bindEffect('runtime', deploymentContract)
            const serviceId = query.serviceId

            const page = yield* deployments.listReleaseSets({
                query: {
                    ...(serviceId === undefined
                        ? { limit: query.limit, offset: query.offset }
                        : { limit: SET_SCAN_LIMIT, offset: 0 }),
                    ...(query.environment === undefined
                        ? {}
                        : { environment: query.environment }),
                },
            })

            if (serviceId === undefined) {
                const list: ReleaseSetList = {
                    items: page.items.map(toReleaseSetSummary),
                    notChecked: [],
                }
                return list
            }

            const notChecked: ReleaseSetList['notChecked'] = []
            const membership = yield* Effect.forEach(
                page.items,
                (item) =>
                    Effect.matchEffect(
                        deployments.getReleaseSet({
                            params: { releaseSetId: item.releaseSetId },
                        }),
                        {
                            onFailure: () => Effect.succeed(null),
                            onSuccess: (set) => Effect.succeed(set),
                        }
                    ),
                { concurrency: SET_READ_CONCURRENCY }
            )

            const matching: typeof page.items = []
            for (const [index, set] of membership.entries()) {
                const item = page.items[index]
                if (item === undefined) continue
                if (set === null) {
                    if (!notChecked.includes('runtime'))
                        notChecked.push('runtime')
                    continue
                }
                const namesIt = set.waves.some((wave) =>
                    wave.members.some(
                        (member) => member.serviceId === serviceId
                    )
                )
                if (namesIt) matching.push(item)
            }

            const list: ReleaseSetList = {
                items: matching
                    .slice(query.offset, query.offset + query.limit)
                    .map(toReleaseSetSummary),
                notChecked,
            }
            return list
        })
    }

    /**
     * Restore every successful member's previous release, newest wave first.
     *
     * The order is the release order reversed, so a set that depended on a wave
     * is unrolled the way it was rolled out. A member that is not a successful
     * release cannot be restored and is reported, not attempted; one service's
     * refusal never stops the others, and the aggregate status says how much of
     * the set was restored.
     */
    rollback(releaseSetId: string, reason: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const deployments = clients.bindEffect('runtime', deploymentContract)
            const set = yield* deployments.getReleaseSet({
                params: { releaseSetId },
            })

            const rolledBack: ReleaseSetRolledBack[] = []
            const failed: ReleaseSetRollbackFailure[] = []

            const waves = [...set.waves].sort(
                (left, right) => right.index - left.index
            )
            for (const wave of waves) {
                for (const member of wave.members) {
                    const deploymentId = member.deploymentId
                    if (member.status !== 'success' || deploymentId === null) {
                        failed.push({
                            serviceId: member.serviceId,
                            deploymentId,
                            reason: `release ${member.status}; only a successful release can be rolled back`,
                        })
                        continue
                    }

                    const attempt = Effect.gen(function* () {
                        const deployment = yield* deployments.findById({
                            params: { id: deploymentId },
                        })
                        if (deployment === null) {
                            return yield* new ReleaseSetInvalidError({
                                reason: 'The release named by the set no longer exists.',
                            })
                        }

                        const successes = yield* deployments.list({
                            query: {
                                limit: TARGET_WINDOW,
                                offset: 0,
                                sortBy: 'createdAt',
                                sortDirection: 'desc',
                                filter: {
                                    serviceId: {
                                        operator: 'eq' as const,
                                        value: member.serviceId,
                                    },
                                    environment: {
                                        operator: 'eq' as const,
                                        value: set.environment,
                                    },
                                    status: {
                                        operator: 'eq' as const,
                                        value: 'success' as const,
                                    },
                                },
                            },
                        })
                        const memberStart = Date.parse(deployment.createdAt)
                        const target = successes.data.find(
                            (candidate) =>
                                candidate.id !== deploymentId &&
                                Date.parse(candidate.createdAt) < memberStart
                        )
                        if (target === undefined) {
                            return yield* new ReleaseSetInvalidError({
                                reason: 'no earlier successful release to restore',
                            })
                        }

                        const done = yield* deployments.rollback({
                            params: { id: deploymentId },
                            body: {
                                targetDeploymentId: target.id,
                                ...(reason === undefined ? {} : { reason }),
                            },
                        })
                        const created = yield* deployments.findById({
                            params: { id: done.rollbackDeploymentId },
                        })
                        return {
                            serviceId: member.serviceId,
                            deploymentId,
                            targetId: target.id,
                            releaseId: done.rollbackDeploymentId,
                            status: rollbackEntryStatus(created?.status),
                        }
                    })

                    const outcome = yield* Effect.matchEffect(attempt, {
                        onFailure: (error) =>
                            Effect.succeed({
                                ok: false as const,
                                reason: reasonOf(error),
                            }),
                        onSuccess: (restored) =>
                            Effect.succeed({ ok: true as const, restored }),
                    })
                    if (outcome.ok) rolledBack.push(outcome.restored)
                    else {
                        failed.push({
                            serviceId: member.serviceId,
                            deploymentId,
                            reason: outcome.reason,
                        })
                    }
                }
            }

            const result: ReleaseSetRollbackResult = toReleaseSetRollback(
                releaseSetId,
                { rolledBack, failed }
            )
            return result
        })
    }
}

export type ReleaseSetServiceShape = ReleaseSetServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class ReleaseSetService extends Context.Service<
    ReleaseSetService,
    ReleaseSetServiceShape
>()('bff/ReleaseSetService') {
    static readonly live = ReleaseSetServiceImpl
}
