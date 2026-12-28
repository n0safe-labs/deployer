import { Context, Effect } from 'effect'

import { identityInternalContract } from '@deployer/identity-contracts'
import type { EffectServiceClient } from '@deployer/service-client'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import type {
    AccessReviewSignal,
    AttentionRow,
    AttentionSharedWrite,
    AttentionUserPatch,
    AttentionUserWrite,
    FailedDeliveryRow,
} from '../attention-item.model'
import type { IdentityAttentionItemSourceType as AttentionItemSourceType } from '@deployer/identity-contracts'

type IdentityInternalClient = EffectServiceClient<
    typeof identityInternalContract
>['raw']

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

export type AttentionItemRepositoryShape = {
    /** Every open shared condition, newest observation first, bounded. */
    readonly listShared: () => Effect.Effect<
        AttentionRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** One person's override rows (state + the snapshot they copied). */
    readonly listUserRows: (
        userId: string
    ) => Effect.Effect<
        AttentionRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findShared: (
        fingerprint: string
    ) => Effect.Effect<
        AttentionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Insert/refresh shared conditions; answers how many rows were written. */
    readonly upsertShared: (
        rows: readonly AttentionSharedWrite[],
        options: { readonly reopen: boolean }
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    /** Upsert override rows applying only `patch`'s state columns on conflict. */
    readonly upsertUserRows: (
        rows: readonly AttentionUserWrite[],
        patch: AttentionUserPatch
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    /** Clear the quiet fields of one person's row; absent is a no-op. */
    readonly updateUserState: (
        userId: string,
        fingerprint: string,
        patch: AttentionUserPatch
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    /** Resolve shared rows of the synced families that the source no longer reports. */
    readonly resolveAbsent: (
        fingerprints: readonly string[],
        sourceTypes: readonly AttentionItemSourceType[],
        at: Date
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    /** Resolve every open shared row of one source identity (an event recovery). */
    readonly resolveSource: (
        sourceType: AttentionItemSourceType,
        sourceId: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    /** Open/overdue campaigns that still have undecided grants. */
    readonly listAccessReviewSignals: (
        _now: Date
    ) => Effect.Effect<
        AccessReviewSignal[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Failed attempts inside the window, newest first. */
    readonly listFailedDeliveries: (
        since: Date
    ) => Effect.Effect<
        FailedDeliveryRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

export class AttentionItemRepository extends Context.Service<
    AttentionItemRepository,
    AttentionItemRepositoryShape
>()('bff/AttentionItemRepository') {
    static readonly live = class AttentionItemRepositoryImpl implements AttentionItemRepositoryShape {
        listShared(): ReturnType<AttentionItemRepositoryShape['listShared']> {
            return withIdentity((client) =>
                client
                    .listAttentionShared({})
                    .pipe(Effect.map((result) => [...result.rows]))
            )
        }

        listUserRows(
            userId: string
        ): ReturnType<AttentionItemRepositoryShape['listUserRows']> {
            return withIdentity((client) =>
                client
                    .listAttentionUserRows({ userId })
                    .pipe(Effect.map((result) => [...result.rows]))
            )
        }

        findShared(
            fingerprint: string
        ): ReturnType<AttentionItemRepositoryShape['findShared']> {
            return withIdentity((client) =>
                client.findAttentionShared({ fingerprint })
            )
        }

        upsertShared(
            rows: readonly AttentionSharedWrite[],
            options: { readonly reopen: boolean }
        ): ReturnType<AttentionItemRepositoryShape['upsertShared']> {
            if (rows.length === 0) return Effect.succeed(0)
            return withIdentity((client) =>
                client
                    .upsertAttentionShared({
                        rows: rows.map((row) => ({ ...row })),
                        reopen: options.reopen,
                    })
                    .pipe(Effect.map((result) => result.written))
            )
        }

        upsertUserRows(
            rows: readonly AttentionUserWrite[],
            patch: AttentionUserPatch
        ): ReturnType<AttentionItemRepositoryShape['upsertUserRows']> {
            if (rows.length === 0) return Effect.void
            return withIdentity((client) =>
                client
                    .upsertAttentionUserRows({
                        rows: rows.map((row) => ({ ...row })),
                        patch: { ...patch },
                    })
                    .pipe(Effect.asVoid)
            )
        }

        updateUserState(
            userId: string,
            fingerprint: string,
            patch: AttentionUserPatch
        ): ReturnType<AttentionItemRepositoryShape['updateUserState']> {
            return withIdentity((client) =>
                client
                    .updateAttentionUserState({
                        userId,
                        fingerprint,
                        patch: { ...patch },
                    })
                    .pipe(Effect.asVoid)
            )
        }

        resolveAbsent(
            fingerprints: readonly string[],
            sourceTypes: readonly AttentionItemSourceType[],
            at: Date
        ): ReturnType<AttentionItemRepositoryShape['resolveAbsent']> {
            if (sourceTypes.length === 0) return Effect.succeed(0)
            return withIdentity((client) =>
                client
                    .resolveAbsentAttentionItems({
                        fingerprints: [...fingerprints],
                        sourceTypes: [...sourceTypes],
                        at,
                    })
                    .pipe(Effect.map((result) => result.resolved))
            )
        }

        resolveSource(
            sourceType: AttentionItemSourceType,
            sourceId: string,
            at: Date
        ): ReturnType<AttentionItemRepositoryShape['resolveSource']> {
            return withIdentity((client) =>
                client
                    .resolveAttentionSource({ sourceType, sourceId, at })
                    .pipe(Effect.map((result) => result.resolved))
            )
        }

        listAccessReviewSignals(
            _now: Date
        ): ReturnType<AttentionItemRepositoryShape['listAccessReviewSignals']> {
            return withIdentity((client) =>
                client
                    .accessReviewSignals({})
                    .pipe(Effect.map((result) => [...result.signals]))
            )
        }

        listFailedDeliveries(
            since: Date
        ): ReturnType<AttentionItemRepositoryShape['listFailedDeliveries']> {
            return withIdentity((client) =>
                client
                    .listFailedNotificationDeliveries({ since })
                    .pipe(
                        Effect.map(({ deliveries }) =>
                            deliveries.map((row) => ({
                                id: row.id,
                                channelId: row.channelId,
                                channelName: row.channelName ?? null,
                                resourceKey: row.resourceKey ?? null,
                                error: row.error,
                                statusCode: row.statusCode,
                                createdAt: row.createdAt.toISOString(),
                            }))
                        )
                    )
            )
        }
    }
}
