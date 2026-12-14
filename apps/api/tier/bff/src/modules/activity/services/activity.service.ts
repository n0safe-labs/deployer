import { Context, Effect } from 'effect'

import { activityContract } from '@deployer/project-contracts/modules/activity/index'
import type {
    ProjectActivityListInput,
    WatchListInput,
    WatchSubscription,
    WatchUnwatchInput,
    WatchWatchInput,
} from '@deployer/project-contracts/modules/activity/index'

import { ServiceClients } from '@/clients/service-clients'

import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

/** User pages read for actor names: the identity service caps a page at 100. */
const USER_WINDOW = 100

/**
 * Activity and watches at the edge (D05): forward the owner, enrich display
 * facts. There is deliberately NO `record` here — the BFF contract has none,
 * and forwarding the internal writer door would let a browser forge feed
 * entries under any actor.
 *
 * Enrichments are best-effort reads over the same ports the Projects screens
 * use, and every failure degrades to the contract's honest null:
 * - `actorName`: the actor's profile name via the identity read; null for a
 *   `system` row, a deleted account, or an unresolved profile — never an
 *   invented name. `isOwn` is the caller's own derivation.
 * - `resourceLabel` (watch list items): the project/service name when that
 *   read answers; null when the resource is gone or not visible (the
 *   subscription itself still lists).
 *
 * Unwatch note: removing a subscription stops FUTURE delivery only. Rows
 * already delivered to the caller's inbox are never deleted by an unwatch —
 * the consumer computed recipients at write time, and history stays history.
 */
class BffActivityServiceImpl {
    list(input: ProjectActivityListInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor('project', activityContract)
            const page = yield* project.list({ query: input })
            const names = yield* this.actorNames(
                page.items.map((event) => event.actorId)
            )
            return {
                items: page.items.map((event) => ({
                    ...event,
                    actorName:
                        event.actorId === null
                            ? null
                            : (names.get(event.actorId) ?? null),
                    isOwn: event.actorId === callerId,
                })),
                total: page.total,
                page: page.page,
                pageSize: page.pageSize,
            }
        })
    }

    watchesList(input: WatchListInput, _callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor('project', activityContract)
            const page = yield* project.watches.list({ query: input })
            const items = yield* Effect.all(
                page.items.map((subscription) =>
                    Effect.gen({ self: this }, function* () {
                        const resourceLabel =
                            yield* this.resourceLabel(subscription)
                        return { ...subscription, resourceLabel }
                    })
                ),
                { concurrency: 'unbounded' }
            )
            return { items, total: page.total }
        })
    }

    watch(input: WatchWatchInput, _callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor('project', activityContract)
            return yield* project.watches.watch(input)
        })
    }

    unwatch(input: WatchUnwatchInput, _callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor('project', activityContract)
            // Stops future delivery only — already-delivered inbox rows are
            // deliberately untouched (see class docs).
            return yield* project.watches.unwatch(input)
        })
    }

    /** Display names for a page of actor ids; unresolved ids stay absent. */
    private actorNames(actorIds: readonly (string | null)[]) {
        return Effect.gen({ self: this }, function* () {
            const ids = [
                ...new Set(
                    actorIds.filter(
                        (id): id is string => id !== null && id !== ''
                    )
                ),
            ].slice(0, USER_WINDOW)
            if (ids.length === 0) return new Map<string, string>()
            const reads = yield* ScreenReadService
            const users = yield* reads
                .listUsers({
                    limit: USER_WINDOW,
                    offset: 0,
                    filter: { id: { operator: 'in' as const, value: ids } },
                })
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (users === null) return new Map<string, string>()
            return new Map(users.data.map((user) => [user.id, user.name]))
        })
    }

    /** The watched thing's display name, or null when it cannot be read. */
    private resourceLabel(subscription: WatchSubscription) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            if (subscription.resourceKind === 'project') {
                const project = yield* reads
                    .findProject(subscription.resourceId)
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                return project?.name ?? null
            }
            const service = yield* reads
                .findService(subscription.resourceId)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            return service?.name ?? null
        })
    }
}

export type BffActivityServiceShape = BffActivityServiceImpl

export class BffActivityService extends Context.Service<
    BffActivityService,
    BffActivityServiceShape
>()('bff/BffActivityService') {
    static readonly live = BffActivityServiceImpl
}
