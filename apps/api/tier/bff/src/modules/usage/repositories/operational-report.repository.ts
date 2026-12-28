import { Context, Effect } from 'effect'

import {
    identityInternalContract,
    type IdentityOperationalReport,
} from '@deployer/identity-contracts'
import type { EffectServiceClient } from '@deployer/service-client'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

/**
 * The generated SLO/incident reports.
 *
 * Identity owns the stored `operational_reports` rows; the BFF renders a report
 * from evidence it composes and stores/fetches it through identity's peer-only
 * internal contract. A report id only resolves in the store that wrote it, which
 * is what keeps `delete` and `file` from answering another producer's id.
 */

export type OperationalReportView = {
    readonly id: string
    readonly kind: 'slo' | 'incident'
    readonly format: 'json' | 'csv'
    readonly status: 'completed' | 'failed'
    readonly title: string
    readonly periodStart: string
    readonly periodEnd: string
    readonly content: string | null
    readonly sizeBytes: number | null
    readonly generatedBy: string | null
    readonly error: string | null
    readonly createdAt: string
}

export type NewOperationalReport = {
    readonly kind: 'slo' | 'incident'
    readonly format: 'json' | 'csv'
    readonly status: 'completed' | 'failed'
    readonly title: string
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly content: string | null
    readonly sizeBytes: number | null
    readonly generatedBy: string | null
    readonly error: string | null
}

type IdentityInternalClient = EffectServiceClient<
    typeof identityInternalContract
>['raw']

const toView = (row: IdentityOperationalReport): OperationalReportView => ({
    id: row.id,
    kind: row.kind,
    format: row.format,
    status: row.status,
    title: row.title,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    content: row.content,
    sizeBytes: row.sizeBytes,
    generatedBy: row.generatedBy,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
})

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

export type OperationalReportRepositoryShape = {
    readonly list: (
        limit: number
    ) => Effect.Effect<
        OperationalReportView[],
        unknown,
        ServiceClients | PlatformSecret
    >
    readonly find: (
        id: string
    ) => Effect.Effect<
        OperationalReportView | null,
        unknown,
        ServiceClients | PlatformSecret
    >
    readonly insert: (
        input: NewOperationalReport
    ) => Effect.Effect<
        OperationalReportView,
        unknown,
        ServiceClients | PlatformSecret
    >
    readonly delete: (
        id: string
    ) => Effect.Effect<boolean, unknown, ServiceClients | PlatformSecret>
}

export class OperationalReportRepository extends Context.Service<
    OperationalReportRepository,
    OperationalReportRepositoryShape
>()('bff/OperationalReportRepository') {
    static readonly live = class OperationalReportRepositoryImpl implements OperationalReportRepositoryShape {
        list(
            limit: number
        ): ReturnType<OperationalReportRepositoryShape['list']> {
            return withIdentity((client) =>
                client
                    .listOperationalReports({
                        limit: Math.max(1, Math.trunc(limit)),
                    })
                    .pipe(Effect.map((result) => result.items.map(toView)))
            )
        }

        find(id: string): ReturnType<OperationalReportRepositoryShape['find']> {
            return withIdentity((client) =>
                client
                    .findOperationalReport({ id })
                    .pipe(Effect.map((row) => (row === null ? null : toView(row))))
            )
        }

        insert(
            input: NewOperationalReport
        ): ReturnType<OperationalReportRepositoryShape['insert']> {
            return withIdentity((client) =>
                client
                    .insertOperationalReport({
                        kind: input.kind,
                        format: input.format,
                        status: input.status,
                        title: input.title,
                        periodStart: input.periodStart,
                        periodEnd: input.periodEnd,
                        content: input.content,
                        sizeBytes: input.sizeBytes,
                        generatedBy: input.generatedBy,
                        error: input.error,
                    })
                    .pipe(Effect.map(toView))
            )
        }

        delete(
            id: string
        ): ReturnType<OperationalReportRepositoryShape['delete']> {
            return withIdentity((client) =>
                client
                    .deleteOperationalReport({ id })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }
    }
}
