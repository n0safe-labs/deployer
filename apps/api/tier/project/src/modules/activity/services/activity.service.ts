import { Context, Effect } from 'effect'

import {
    ProjectForbidden,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import { assertProjectAccessWithRole } from '@/modules/project/services/project-access'

import { watchNotVisibleError } from '../domain/activity.errors'
import { ActivityStore } from '../repositories/activity.repository'

import type { ProjectActivityEventRow } from '@deployer/schema/global/project/project-activity'
import type { WatchSubscriptionRow } from '@deployer/schema/global/project/watch-subscription'
import type {
    ProjectActivityListInput,
    WatchListInput,
    WatchSubscription,
    WatchUnwatchInput,
    WatchWatchInput,
} from '@deployer/project-contracts/modules/activity/index'

const toEvent = (row: ProjectActivityEventRow) => ({
    id: row.id,
    projectId: row.projectId,
    kind: row.kind,
    actorId: row.actorId,
    actorKind: row.actorKind,
    resourceKind: row.resourceKind,
    resourceId: row.resourceId,
    resourceLabel: row.resourceLabel,
    href: row.href,
    detail: row.detail,
    createdAt: row.createdAt.toISOString(),
})

const toSubscription = (row: WatchSubscriptionRow): WatchSubscription => ({
    id: row.id,
    projectId: row.projectId,
    resourceKind: row.resourceKind,
    resourceId: row.resourceId,
    createdAt: row.createdAt.toISOString(),
})

/**
 * The activity feed read and the caller's watches (D05).
 *
 * Permission model, in one place:
 * - `list` needs project `read` access, proved with the neighbours'
 *   `assertProjectAccessWithRole` (a missing project is their
 *   `ResourceNotFound`; a non-member is their `ProjectForbidden` — the
 *   invisible-project convention, existence not leaked beyond it).
 * - `watch` needs the same read access AND, for a service target, proof the
 *   service belongs to that project. Either failure is the typed
 *   `WATCH_NOT_VISIBLE` refusal: a watch is a subscription, not an access
 *   grant, and the screen must be able to say WHICH target was refused
 *   without learning whether the project exists.
 * - `watches.list`/`unwatch` act on the caller's own rows only; the user is
 *   derived from the authenticated caller, never from input.
 * - Unwatch removes the subscription row only. Already-delivered attention
 *   rows in the BFF are never touched: delivery stops from the NEXT activity
 *   write, which is computed from live subscriptions at write time.
 */
class ActivityServiceImpl {
    list(input: ProjectActivityListInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccessWithRole(
                input.projectId,
                callerId,
                'read'
            )
            const store = yield* ActivityStore
            const { rows, total } = yield* store.listEvents({
                projectId: input.projectId,
                kinds: input.kinds,
                actorId: input.actorId,
                from:
                    input.from === undefined ? undefined : new Date(input.from),
                to: input.to === undefined ? undefined : new Date(input.to),
                page: input.page,
                pageSize: input.pageSize,
            })
            return {
                items: rows.map(toEvent),
                total,
                page: input.page,
                pageSize: input.pageSize,
            }
        })
    }

    watchesList(input: WatchListInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ActivityStore
            const rows = yield* store.listWatches(callerId, input.projectId)
            return { items: rows.map(toSubscription), total: rows.length }
        })
    }

    watch(input: WatchWatchInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const notVisible = () =>
                watchNotVisibleError({
                    projectId: input.projectId,
                    resourceKind: input.resourceKind,
                    resourceId: input.resourceId,
                })

            // Visibility first, as the typed refusal: an unreadable project
            // and a service outside it are the same answer (see class docs).
            const access = yield* Effect.result(
                assertProjectAccessWithRole(input.projectId, callerId, 'read')
            )
            if (access._tag === 'Failure') {
                const failure = access.failure
                if (
                    failure instanceof ProjectForbidden ||
                    failure instanceof ResourceNotFound
                ) {
                    return yield* Effect.fail(notVisible())
                }
                return yield* Effect.fail(failure)
            }

            const store = yield* ActivityStore
            if (input.resourceKind === 'project') {
                // The contract refine already demands this over HTTP; a
                // direct service caller gets the same refusal, not a row
                // watching a project from another project's scope.
                if (input.resourceId !== input.projectId) {
                    return yield* Effect.fail(notVisible())
                }
            } else {
                const service = yield* store.findServiceProject(
                    input.resourceId
                )
                if (service === null || service.projectId !== input.projectId) {
                    return yield* Effect.fail(notVisible())
                }
            }

            const organizationId = yield* store.findProjectOrganizationId(
                input.projectId
            )
            if (organizationId === null) {
                return yield* Effect.fail(notVisible())
            }

            // Idempotent: the unique triple returns the existing row.
            const row = yield* store.upsertWatch({
                organizationId,
                userId: callerId,
                projectId: input.projectId,
                resourceKind: input.resourceKind,
                resourceId: input.resourceId,
            })
            return { subscription: toSubscription(row) }
        })
    }

    unwatch(input: WatchUnwatchInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ActivityStore
            yield* store.deleteWatch(
                callerId,
                input.resourceKind,
                input.resourceId
            )
            // Future writes only: rows already delivered to the caller's
            // inbox stay delivered (and dismissible) — see class docs.
            return { ok: true }
        })
    }
}

export type ActivityServiceShape = ActivityServiceImpl

/** Effect key = NestJS token. */
export class ActivityService extends Context.Service<
    ActivityService,
    ActivityServiceShape
>()('project/ActivityService') {
    static readonly live: ActivityServiceShape = new ActivityServiceImpl()
}
