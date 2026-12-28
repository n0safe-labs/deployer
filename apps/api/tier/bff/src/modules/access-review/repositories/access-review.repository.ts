import { Context, Effect } from 'effect'

import type { AccessReviewStatus } from '@deployer/bff-contracts'
import {
    identityInternalContract,
    type IdentityAccessReviewCampaignRow as AccessReviewCampaignRow,
    type IdentityAccessReviewEventKind,
    type IdentityAccessReviewItemRow as AccessReviewItemRow,
} from '@deployer/identity-contracts'
import type { EffectServiceClient } from '@deployer/service-client'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

type IdentityInternalClient = EffectServiceClient<
    typeof identityInternalContract
>['raw']

/** The row the service inserts for a new campaign. Ids and timestamps are database-owned. */
export type NewAccessReviewCampaign = {
    readonly organizationId: string
    readonly name: string
    readonly scope: 'organization' | 'project'
    readonly projectId: string | null
    readonly status: AccessReviewStatus
    readonly recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
    readonly dueAt: Date | null
    readonly reviewerUserIds: readonly string[]
    readonly createdBy: string
    readonly previousCampaignId: string | null
    readonly nextDueAt: Date | null
}

/** One frozen grant, as the snapshot builder produces it. */
export type NewAccessReviewItem = {
    readonly subjectUserId: string
    readonly subjectLabel: string
    readonly grantKind: 'organization_member' | 'role_grant'
    readonly grantRef: Readonly<Record<string, unknown>>
    readonly grantSnapshot: Readonly<Record<string, unknown>>
    readonly grantKey: string
}

export type AccessReviewCampaignPatch = {
    readonly status?: AccessReviewStatus
    readonly startedAt?: Date | null
    readonly completedAt?: Date | null
    readonly nextDueAt?: Date | null
    readonly updatedAt?: Date
}

export type AccessReviewListFilter = {
    readonly organizationId: string
    readonly status?: AccessReviewStatus | undefined
    readonly scope?: 'organization' | 'project' | undefined
    readonly beforeId?: string | undefined
    readonly limit: number
}

export type AccessReviewCampaignPage = {
    readonly rows: readonly AccessReviewCampaignRow[]
    readonly hasMore: boolean
}

/** The minimal item facts the list counters need; the list does not load full snapshots. */
export type AccessReviewItemFactsRow = {
    readonly campaignId: string
    readonly decision: 'keep' | 'revoke' | 'flag' | null
    readonly appliedAt: Date | null
    readonly applyError: string | null
}

export type NewAccessReviewEvent = {
    readonly campaignId: string
    readonly itemId: string | null
    readonly kind: IdentityAccessReviewEventKind
    readonly actorUserId: string | null
    readonly detail: Readonly<Record<string, unknown>>
}

const withIdentity = <A>(
    run: (client: IdentityInternalClient) => Effect.Effect<A, unknown>
): Effect.Effect<A, StorageFailure, ServiceClients | PlatformSecret> =>
    Effect.gen(function* () {
        const clients = yield* ServiceClients
        const token = yield* identityInternalToken({ source: 'svc-bff' })
        const client = clients.systemActorEffectFor(
            'identity',
            identityInternalContract,
            token
        )
        return yield* run(client)
    }).pipe(
        Effect.mapError((cause) =>
            cause instanceof StorageFailure
                ? cause
                : new StorageFailure({ cause })
        )
    )

export type AccessReviewRepositoryShape = {
    readonly insertCampaign: (
        row: NewAccessReviewCampaign
    ) => Effect.Effect<
        AccessReviewCampaignRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCampaign: (
        id: string
    ) => Effect.Effect<
        AccessReviewCampaignRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCampaignByPrevious: (
        previousCampaignId: string
    ) => Effect.Effect<
        AccessReviewCampaignRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listCampaigns: (
        filter: AccessReviewListFilter
    ) => Effect.Effect<
        AccessReviewCampaignPage,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateCampaign: (
        id: string,
        patch: AccessReviewCampaignPatch
    ) => Effect.Effect<
        AccessReviewCampaignRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertItems: (
        campaignId: string,
        rows: readonly NewAccessReviewItem[]
    ) => Effect.Effect<
        number,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findItems: (
        campaignId: string
    ) => Effect.Effect<
        readonly AccessReviewItemRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findItem: (
        campaignId: string,
        itemId: string
    ) => Effect.Effect<
        AccessReviewItemRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly setDecision: (input: {
        readonly campaignId: string
        readonly itemId: string
        readonly decision: 'keep' | 'revoke' | 'flag'
        readonly decidedBy: string
        readonly decidedAt: Date
        readonly note: string | null
    }) => Effect.Effect<
        AccessReviewItemRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly markApplied: (
        itemId: string,
        appliedAt: Date
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly markFailed: (
        itemId: string,
        error: string
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    /** The counters for a page of campaigns in ONE read, so a list is not N+1. */
    readonly itemFactsFor: (
        campaignIds: readonly string[]
    ) => Effect.Effect<
        readonly AccessReviewItemFactsRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertEvent: (
        event: NewAccessReviewEvent
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
}

/**
 * Remote adapter for identity-owned access-review campaigns, items and events.
 *
 * The BFF composes the access-review screen; identity owns the rows and
 * answers these operations through its peer-only internal contract.
 */
export class AccessReviewRepository extends Context.Service<
    AccessReviewRepository,
    AccessReviewRepositoryShape
>()('bff/AccessReviewRepository') {
    static readonly live = class AccessReviewRepositoryImpl implements AccessReviewRepositoryShape {
        insertCampaign(
            row: NewAccessReviewCampaign
        ): ReturnType<AccessReviewRepositoryShape['insertCampaign']> {
            return withIdentity((client) =>
                client.insertAccessReviewCampaign({
                    organizationId: row.organizationId,
                    name: row.name,
                    scope: row.scope,
                    projectId: row.projectId,
                    status: row.status,
                    recurrence: row.recurrence,
                    dueAt: row.dueAt,
                    reviewerUserIds: [...row.reviewerUserIds],
                    createdBy: row.createdBy,
                    previousCampaignId: row.previousCampaignId,
                    nextDueAt: row.nextDueAt,
                })
            )
        }

        findCampaign(
            id: string
        ): ReturnType<AccessReviewRepositoryShape['findCampaign']> {
            return withIdentity((client) =>
                client.findAccessReviewCampaign({ id })
            )
        }

        findCampaignByPrevious(
            previousCampaignId: string
        ): ReturnType<AccessReviewRepositoryShape['findCampaignByPrevious']> {
            return withIdentity((client) =>
                client.findAccessReviewCampaignByPrevious({
                    previousCampaignId,
                })
            )
        }

        listCampaigns(
            filter: AccessReviewListFilter
        ): ReturnType<AccessReviewRepositoryShape['listCampaigns']> {
            return withIdentity((client) =>
                client.listAccessReviewCampaigns({
                    organizationId: filter.organizationId,
                    ...(filter.status === undefined
                        ? {}
                        : { status: filter.status }),
                    ...(filter.scope === undefined
                        ? {}
                        : { scope: filter.scope }),
                    ...(filter.beforeId === undefined
                        ? {}
                        : { beforeId: filter.beforeId }),
                    limit: filter.limit,
                })
            )
        }

        updateCampaign(
            id: string,
            patch: AccessReviewCampaignPatch
        ): ReturnType<AccessReviewRepositoryShape['updateCampaign']> {
            return withIdentity((client) =>
                client.updateAccessReviewCampaign({
                    id,
                    patch: {
                        ...(patch.status === undefined
                            ? {}
                            : { status: patch.status }),
                        ...(patch.startedAt === undefined
                            ? {}
                            : { startedAt: patch.startedAt }),
                        ...(patch.completedAt === undefined
                            ? {}
                            : { completedAt: patch.completedAt }),
                        ...(patch.nextDueAt === undefined
                            ? {}
                            : { nextDueAt: patch.nextDueAt }),
                        ...(patch.updatedAt === undefined
                            ? {}
                            : { updatedAt: patch.updatedAt }),
                    },
                })
            )
        }

        insertItems(
            campaignId: string,
            rows: readonly NewAccessReviewItem[]
        ): ReturnType<AccessReviewRepositoryShape['insertItems']> {
            if (rows.length === 0) return Effect.succeed(0)
            return withIdentity((client) =>
                client
                    .insertAccessReviewItems({
                        campaignId,
                        rows: rows.map((row) => ({
                            subjectUserId: row.subjectUserId,
                            subjectLabel: row.subjectLabel,
                            grantKind: row.grantKind,
                            grantRef: { ...row.grantRef },
                            grantSnapshot: { ...row.grantSnapshot },
                            grantKey: row.grantKey,
                        })),
                    })
                    .pipe(Effect.map((result) => result.inserted))
            )
        }

        findItems(
            campaignId: string
        ): ReturnType<AccessReviewRepositoryShape['findItems']> {
            return withIdentity((client) =>
                client
                    .findAccessReviewItems({ campaignId })
                    .pipe(Effect.map((result) => result.items))
            )
        }

        findItem(
            campaignId: string,
            itemId: string
        ): ReturnType<AccessReviewRepositoryShape['findItem']> {
            return withIdentity((client) =>
                client.findAccessReviewItem({ campaignId, itemId })
            )
        }

        setDecision(
            input: Parameters<AccessReviewRepositoryShape['setDecision']>[0]
        ): ReturnType<AccessReviewRepositoryShape['setDecision']> {
            return withIdentity((client) =>
                client.setAccessReviewItemDecision(input)
            )
        }

        markApplied(
            itemId: string,
            appliedAt: Date
        ): ReturnType<AccessReviewRepositoryShape['markApplied']> {
            return withIdentity((client) =>
                client
                    .markAccessReviewItemApplied({ itemId, appliedAt })
                    .pipe(Effect.asVoid)
            )
        }

        markFailed(
            itemId: string,
            error: string
        ): ReturnType<AccessReviewRepositoryShape['markFailed']> {
            return withIdentity((client) =>
                client
                    .markAccessReviewItemFailed({ itemId, error })
                    .pipe(Effect.asVoid)
            )
        }

        itemFactsFor(
            campaignIds: readonly string[]
        ): ReturnType<AccessReviewRepositoryShape['itemFactsFor']> {
            if (campaignIds.length === 0) return Effect.succeed([])
            return withIdentity((client) =>
                client
                    .accessReviewItemFacts({ campaignIds: [...campaignIds] })
                    .pipe(Effect.map((result) => result.facts))
            )
        }

        insertEvent(
            event: NewAccessReviewEvent
        ): ReturnType<AccessReviewRepositoryShape['insertEvent']> {
            return withIdentity((client) =>
                client
                    .insertAccessReviewEvent({
                        campaignId: event.campaignId,
                        itemId: event.itemId,
                        kind: event.kind,
                        actorUserId: event.actorUserId,
                        detail: { ...event.detail },
                    })
                    .pipe(Effect.asVoid)
            )
        }
    }
}
