import { Context, Effect } from 'effect'

import type {
    IdentityBillingDunningAttemptRow,
    IdentityBillingInvoiceActor,
    IdentityBillingInvoiceEventRow,
    IdentityBillingInvoiceLineRow,
    IdentityBillingInvoicePatch,
    IdentityBillingInvoiceRow,
    IdentityBillingInvoiceStatus,
    IdentityBillingTaxBehavior,
    IdentityNewBillingDunningAttempt,
    IdentityNewBillingInvoice,
    IdentityNewBillingInvoiceLine,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import type { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

export type BillingInvoiceRow = IdentityBillingInvoiceRow
export type BillingInvoiceLineRow = IdentityBillingInvoiceLineRow
export type BillingInvoiceEventRow = IdentityBillingInvoiceEventRow
export type BillingDunningAttemptRow = IdentityBillingDunningAttemptRow
export type BillingInvoiceStatus = IdentityBillingInvoiceStatus
export type BillingInvoiceActor = IdentityBillingInvoiceActor
export type BillingTaxBehavior = IdentityBillingTaxBehavior

export type NewInvoice = IdentityNewBillingInvoice
export type NewInvoiceLine = IdentityNewBillingInvoiceLine
export type InvoicePatch = IdentityBillingInvoicePatch
export type NewDunningAttempt = IdentityNewBillingDunningAttempt

export type InvoiceListFilter = {
    readonly status?: BillingInvoiceStatus | undefined
    readonly offset: number
    readonly limit: number
}

export type InvoicePage = {
    readonly rows: readonly BillingInvoiceRow[]
    readonly total: number
}

export type DunningPatch = {
    readonly status?: IdentityBillingDunningAttemptRow['status']
    readonly attemptedAt?: Date | null
    readonly nextRetryAt?: Date | null
    readonly error?: string | null
    readonly providerErrorCode?: string | null
}

const invoicePatchInput = (patch: InvoicePatch) => ({
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.amountPaidMinor === undefined
        ? {}
        : { amountPaidMinor: patch.amountPaidMinor }),
    ...(patch.amountDueMinor === undefined
        ? {}
        : { amountDueMinor: patch.amountDueMinor }),
    ...(patch.issuedAt === undefined ? {} : { issuedAt: patch.issuedAt }),
    ...(patch.dueAt === undefined ? {} : { dueAt: patch.dueAt }),
    ...(patch.paidAt === undefined ? {} : { paidAt: patch.paidAt }),
    ...(patch.voidedAt === undefined ? {} : { voidedAt: patch.voidedAt }),
    ...(patch.providerInvoiceId === undefined
        ? {}
        : { providerInvoiceId: patch.providerInvoiceId }),
    ...(patch.notes === undefined ? {} : { notes: patch.notes }),
})

const dunningPatchInput = (patch: DunningPatch) => ({
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.attemptedAt === undefined
        ? {}
        : { attemptedAt: patch.attemptedAt }),
    ...(patch.nextRetryAt === undefined
        ? {}
        : { nextRetryAt: patch.nextRetryAt }),
    ...(patch.error === undefined ? {} : { error: patch.error }),
    ...(patch.providerErrorCode === undefined
        ? {}
        : { providerErrorCode: patch.providerErrorCode }),
})

export type InvoiceRepositoryShape = {
    readonly listInvoices: (
        filter: InvoiceListFilter
    ) => Effect.Effect<
        InvoicePage,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findInvoice: (
        id: string
    ) => Effect.Effect<
        BillingInvoiceRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findLiveInvoiceForPeriod: (input: {
        readonly billingAccountId: string
        readonly periodStart: Date
        readonly periodEnd: Date
    }) => Effect.Effect<
        BillingInvoiceRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findInvoiceByProviderId: (
        providerInvoiceId: string
    ) => Effect.Effect<
        BillingInvoiceRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertInvoiceWithLines: (
        invoice: NewInvoice,
        lines: readonly NewInvoiceLine[],
        actor: BillingInvoiceActor,
        reason: string
    ) => Effect.Effect<
        BillingInvoiceRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateInvoice: (
        id: string,
        patch: InvoicePatch
    ) => Effect.Effect<
        BillingInvoiceRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listLines: (
        invoiceId: string
    ) => Effect.Effect<
        readonly BillingInvoiceLineRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listEvents: (
        invoiceId: string
    ) => Effect.Effect<
        readonly BillingInvoiceEventRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertEvent: (input: {
        readonly invoiceId: string
        readonly fromStatus: BillingInvoiceStatus | null
        readonly toStatus: BillingInvoiceStatus
        readonly actor: BillingInvoiceActor
        readonly reason: string | null
    }) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly listDunning: (
        invoiceId: string
    ) => Effect.Effect<
        readonly BillingDunningAttemptRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly nextDunningAttemptNumber: (
        invoiceId: string
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    readonly insertDunning: (
        input: NewDunningAttempt
    ) => Effect.Effect<
        BillingDunningAttemptRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateDunning: (
        invoiceId: string,
        fromStatuses: readonly BillingDunningAttemptRow['status'][],
        patch: DunningPatch
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
}

/** The invoice store adapter over identity's peer-only internal contract. */
export class InvoiceRepository extends Context.Service<
    InvoiceRepository,
    InvoiceRepositoryShape
>()('bff/InvoiceRepository') {
    static readonly live = class InvoiceRepositoryImpl implements InvoiceRepositoryShape {
        listInvoices(
            filter: InvoiceListFilter
        ): ReturnType<InvoiceRepositoryShape['listInvoices']> {
            return callIdentityInternal((client) =>
                client.listBillingInvoices({
                    organizationId: currentOrganizationId(),
                    filter: {
                        status: filter.status ?? null,
                        offset: filter.offset,
                        limit: filter.limit,
                    },
                })
            )
        }

        findInvoice(
            id: string
        ): ReturnType<InvoiceRepositoryShape['findInvoice']> {
            return callIdentityInternal((client) =>
                client.findBillingInvoice({
                    id,
                    organizationId: currentOrganizationId(),
                })
            )
        }

        findLiveInvoiceForPeriod(
            input: Parameters<
                InvoiceRepositoryShape['findLiveInvoiceForPeriod']
            >[0]
        ): ReturnType<InvoiceRepositoryShape['findLiveInvoiceForPeriod']> {
            return callIdentityInternal((client) =>
                client.findLiveBillingInvoiceForPeriod({
                    organizationId: currentOrganizationId(),
                    billingAccountId: input.billingAccountId,
                    periodStart: input.periodStart,
                    periodEnd: input.periodEnd,
                })
            )
        }

        findInvoiceByProviderId(
            providerInvoiceId: string
        ): ReturnType<InvoiceRepositoryShape['findInvoiceByProviderId']> {
            return callIdentityInternal((client) =>
                client.findBillingInvoiceByProviderId({ providerInvoiceId })
            )
        }

        insertInvoiceWithLines(
            invoice: NewInvoice,
            lines: readonly NewInvoiceLine[],
            actor: BillingInvoiceActor,
            reason: string
        ): ReturnType<InvoiceRepositoryShape['insertInvoiceWithLines']> {
            return callIdentityInternal((client) =>
                client.insertBillingInvoiceWithLines({
                    invoice: { ...invoice },
                    lines: lines.map((line) => ({ ...line })),
                    actor,
                    reason,
                })
            )
        }

        updateInvoice(
            id: string,
            patch: InvoicePatch
        ): ReturnType<InvoiceRepositoryShape['updateInvoice']> {
            return callIdentityInternal((client) =>
                client.updateBillingInvoice({
                    id,
                    patch: invoicePatchInput(patch),
                })
            )
        }

        listLines(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['listLines']> {
            return callIdentityInternal((client) =>
                client
                    .listBillingInvoiceLines({ invoiceId })
                    .pipe(Effect.map((result) => result.lines))
            )
        }

        listEvents(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['listEvents']> {
            return callIdentityInternal((client) =>
                client
                    .listBillingInvoiceEvents({ invoiceId })
                    .pipe(Effect.map((result) => result.events))
            )
        }

        insertEvent(
            input: Parameters<InvoiceRepositoryShape['insertEvent']>[0]
        ): ReturnType<InvoiceRepositoryShape['insertEvent']> {
            return callIdentityInternal((client) =>
                client
                    .insertBillingInvoiceEvent({ ...input })
                    .pipe(Effect.asVoid)
            )
        }

        listDunning(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['listDunning']> {
            return callIdentityInternal((client) =>
                client
                    .listBillingDunning({ invoiceId })
                    .pipe(Effect.map((result) => result.attempts))
            )
        }

        nextDunningAttemptNumber(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['nextDunningAttemptNumber']> {
            return callIdentityInternal((client) =>
                client
                    .nextBillingDunningAttemptNumber({ invoiceId })
                    .pipe(Effect.map((result) => result.attemptNumber))
            )
        }

        insertDunning(
            input: NewDunningAttempt
        ): ReturnType<InvoiceRepositoryShape['insertDunning']> {
            return callIdentityInternal((client) =>
                client.insertBillingDunning({ ...input })
            )
        }

        updateDunning(
            invoiceId: string,
            fromStatuses: readonly IdentityBillingDunningAttemptRow['status'][],
            patch: DunningPatch
        ): ReturnType<InvoiceRepositoryShape['updateDunning']> {
            return callIdentityInternal((client) =>
                client
                    .updateBillingDunning({
                        invoiceId,
                        fromStatuses: [...fromStatuses],
                        patch: dunningPatchInput(patch),
                    })
                    .pipe(Effect.asVoid)
            )
        }
    }
}
