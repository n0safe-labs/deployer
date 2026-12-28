import { randomBytes, randomUUID } from 'node:crypto'

import { Context, Effect, Result } from 'effect'

import type {
    BillingFile,
    BillingInvoiceCreateDraftInput,
    BillingInvoiceDetail,
    BillingInvoiceLine,
    BillingInvoiceList,
    BillingInvoiceListQuery,
    BillingInvoiceMarkPaidInput,
    BillingInvoiceMarkUncollectibleInput,
    BillingInvoicePreview,
    BillingInvoicePreviewQuery,
    BillingInvoiceVoidInput,
    BillingMetric,
} from '@deployer/bff-contracts/modules/billing'
import { PROJECT_PLAN_CATALOG } from '@deployer/contracts-entities'
import { projectContract } from '@deployer/project-contracts'
import {
    meteringContract as runtimeMeteringContract,
    type MeteringBucket,
} from '@deployer/runtime-contracts'
import type {
    BillingInvoiceRow,
    BillingInvoiceStatus,
} from '../../repositories/invoice.repository'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { attempt, newOutcomes } from '../../../settings/read-outcome'
import {
    BillingConflictError,
    BillingDependencyMissingError,
    BillingNotFoundError,
    BillingProviderError,
    BillingValidationError,
} from '../../billing.errors'
import {
    ignored,
    processed,
    type BillingProviderEventResult,
} from '../../billing.events'
import { toInvoice, toInvoiceDetail } from '../../billing.mapper'
import { BillingClientsPort } from '../../billing.clients.port'
import { taxMinor } from '../../domain/money'
import { meteringWindowFor } from '../../domain/period'
import { rateShowback, type RatingCostCentre } from '../../domain/rating'
import { StripeProvider } from '../../providers/stripe.provider'
import { BillingAccountRepository } from '../../repositories/billing-account.repository'
import { CostAllocationRepository } from '../../repositories/cost-allocation.repository'
import {
    InvoiceRepository,
    type NewInvoiceLine,
} from '../../repositories/invoice.repository'

/**
 * Invoicing and dunning.
 *
 * ── WHY PREVIEW AND DRAFT SHARE ONE COMPUTATION ─────────────────────────────
 * A draft that prices differently from the preview it came from is a lie the
 * operator only discovers after issuing it. Both call `compute`, which is the
 * one place a period is read, filtered, rated and taxed. Drafting then freezes
 * those lines; issuing never re-prices.
 *
 * ── WHY NOTHING IS INVENTED ─────────────────────────────────────────────────
 * A missing meter, project list, price sheet or plan price produces no line and
 * a named entry in `notChecked`; `complete` is false. An invoice is never
 * marked paid by a redirect, never given a storage charge that metering cannot
 * measure, and never totals a metric it could not price.
 */

const METRIC_LABEL: Readonly<Record<BillingMetric, string>> = {
    cpu_core_seconds: 'CPU',
    memory_byte_seconds: 'Memory',
    egress_bytes: 'Egress',
    storage_byte_seconds: 'Storage',
}

const DUE_DAYS_DEFAULT = 30
const DUNNING_MAX_DEFAULT = 3
const RETRY_BACKOFF_DAYS = [3, 5, 7] as const

function envPositiveInt(name: string, fallback: number): number {
    const raw = process.env[name]
    if (raw === undefined || raw === '') return fallback
    const parsed = Number(raw)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function randomSuffix(length: number): string {
    let value = 0n
    for (const byte of randomBytes(8)) {
        value = value * 256n + BigInt(byte)
    }
    return value.toString(36).padStart(length, '0').slice(-length)
}

function parseIso(value: string): Date | null {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function csvCell(value: string | number | boolean | null): string {
    const text = value === null ? '' : String(value)
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function csvRow(values: readonly (string | number | boolean | null)[]): string {
    return values.map(csvCell).join(',')
}

function invoiceNumber(periodStart: Date): string {
    return `INV-${String(periodStart.getUTCFullYear())}-${randomSuffix(6)}`
}

function costCentreRatings(
    centres: readonly {
        readonly id: string
        readonly code: string
        readonly name: string
    }[],
    assignments: readonly {
        readonly costCentreId: string
        readonly projectId: string
        readonly environment: string
    }[]
): RatingCostCentre[] {
    return centres.map((centre) => ({
        id: centre.id,
        code: centre.code,
        name: centre.name,
        assignments: assignments.filter(
            (assignment) => assignment.costCentreId === centre.id
        ),
    }))
}

type InvoiceComputation = {
    readonly currency: string
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly subtotalMinor: number
    readonly taxMinor: number
    readonly totalMinor: number
    readonly taxRateBps: number
    readonly lines: readonly NewInvoiceLine[]
    readonly notChecked: readonly string[]
    readonly complete: boolean
    readonly priceSheetId: string | null
    readonly billingAccountId: string
    readonly organizationId: string
    readonly provider: 'manual' | 'stripe'
    readonly subscriptionPlanId: string | null
}

class InvoiceServiceImpl {
    list(
        query: BillingInvoiceListQuery
    ): Effect.Effect<
        BillingInvoiceList,
        StorageFailure,
        InvoiceRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* InvoiceRepository
            const page = yield* repository.listInvoices(query)
            return {
                invoices: page.rows.map(toInvoice),
                total: page.total,
            }
        })
    }

    get(
        id: string
    ): Effect.Effect<
        BillingInvoiceDetail,
        StorageFailure | BillingNotFoundError,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const invoice = yield* this.findInvoice(id)
            return yield* this.detailOf(invoice)
        })
    }

    preview(
        query: BillingInvoicePreviewQuery
    ): Effect.Effect<
        BillingInvoicePreview,
        StorageFailure | BillingNotFoundError | BillingValidationError,
        | InvoiceRepository
        | ServiceClients
        | PlatformSecret
        | BillingAccountRepository
        | CostAllocationRepository
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const computed = yield* this.compute(query)
            const lines: BillingInvoiceLine[] = computed.lines.map((line) => ({
                id: randomUUID(),
                kind: line.kind,
                description: line.description,
                metric: line.metric,
                quantity: line.quantity,
                unit: line.unit,
                unitSize: line.unitSize,
                unitPriceMinor: line.unitPriceMinor,
                amountMinor: line.amountMinor,
                currency: line.currency,
                projectId: line.projectId,
                environment: line.environment,
                costCentreId: line.costCentreId,
            }))
            return {
                currency: computed.currency,
                periodStart: computed.periodStart.toISOString(),
                periodEnd: computed.periodEnd.toISOString(),
                subtotalMinor: computed.subtotalMinor,
                taxMinor: computed.taxMinor,
                totalMinor: computed.totalMinor,
                taxRateBps: computed.taxRateBps,
                lines,
                notChecked: [...computed.notChecked],
                complete: computed.complete,
            }
        })
    }

    createDraft(
        input: BillingInvoiceCreateDraftInput
    ): Effect.Effect<
        BillingInvoiceDetail,
        | StorageFailure
        | BillingNotFoundError
        | BillingValidationError
        | BillingConflictError,
        | InvoiceRepository
        | ServiceClients
        | PlatformSecret
        | BillingAccountRepository
        | CostAllocationRepository
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InvoiceRepository
            const computed = yield* this.compute(input)
            const existing = yield* repository.findLiveInvoiceForPeriod({
                billingAccountId: computed.billingAccountId,
                periodStart: computed.periodStart,
                periodEnd: computed.periodEnd,
            })
            if (existing !== null) {
                return yield* this.detailOf(existing)
            }
            if (computed.lines.length === 0) {
                return yield* new BillingValidationError({
                    reason: 'This period has no billable lines; check the metering window and the active price sheet.',
                })
            }
            // The detail has no `notChecked` field, so the caveat is frozen
            // into the document: a reader must be able to tell why a usage
            // line is missing without re-running the preview.
            const caveat =
                computed.notChecked.length === 0
                    ? null
                    : `Usage not checked: ${computed.notChecked.join(', ')}.`
            const notes =
                [input.notes?.trim(), caveat]
                    .filter(
                        (part): part is string =>
                            part !== undefined && part !== null && part !== ''
                    )
                    .join(' ') || null

            let lastFailure: StorageFailure | null = null
            for (let attemptIndex = 0; attemptIndex < 5; attemptIndex += 1) {
                const result = yield* Effect.result(
                    repository.insertInvoiceWithLines(
                        {
                            organizationId: computed.organizationId,
                            billingAccountId: computed.billingAccountId,
                            number: invoiceNumber(computed.periodStart),
                            status: 'draft',
                            currency: computed.currency,
                            subtotalMinor: computed.subtotalMinor,
                            taxMinor: computed.taxMinor,
                            totalMinor: computed.totalMinor,
                            amountPaidMinor: 0,
                            amountDueMinor: computed.totalMinor,
                            taxRateBps: computed.taxRateBps,
                            taxBehavior: 'exclusive',
                            taxReverseCharge: false,
                            periodStart: computed.periodStart,
                            periodEnd: computed.periodEnd,
                            provider: computed.provider,
                            priceSheetId: computed.priceSheetId,
                            notes,
                        },
                        computed.lines,
                        'system',
                        'Draft created from the billing preview.'
                    )
                )
                if (Result.isSuccess(result)) {
                    return yield* this.detailOf(result.success)
                }
                lastFailure = result.failure
            }
            if (lastFailure !== null) return yield* lastFailure
            return yield* new BillingConflictError({
                reason: 'The draft invoice number could not be allocated.',
            })
        })
    }

    issue(
        id: string
    ): Effect.Effect<
        BillingInvoiceDetail,
        | StorageFailure
        | BillingNotFoundError
        | BillingConflictError
        | BillingValidationError,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InvoiceRepository
            const invoice = yield* this.findInvoice(id)
            if (invoice.status !== 'draft') {
                return yield* new BillingConflictError({
                    reason: `This invoice is ${invoice.status}; only a draft can be issued.`,
                })
            }
            const [lines] = yield* Effect.all(
                [
                    repository.listLines(invoice.id),
                    repository.listDunning(invoice.id),
                ] as const,
                { concurrency: 'unbounded' }
            )
            if (lines.length === 0) {
                return yield* new BillingValidationError({
                    reason: 'An invoice needs at least one line before it can be issued.',
                })
            }
            if (invoice.totalMinor <= 0) {
                return yield* new BillingValidationError({
                    reason: 'An invoice must total more than zero before it can be issued.',
                })
            }
            const now = new Date()
            const dueDays = envPositiveInt(
                'BILLING_INVOICE_DUE_DAYS',
                DUE_DAYS_DEFAULT
            )
            const dueAt = new Date(
                now.getTime() + dueDays * 24 * 60 * 60 * 1000
            )
            const updated = yield* repository.updateInvoice(invoice.id, {
                status: 'open',
                issuedAt: now,
                dueAt,
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoice.id,
                })
            }
            yield* repository.insertEvent({
                invoiceId: invoice.id,
                fromStatus: 'draft',
                toStatus: 'open',
                actor: 'manual',
                reason: `Issued with ${String(dueDays)} days to pay.`,
            })
            yield* repository.insertDunning({
                invoiceId: invoice.id,
                attemptNumber: 1,
                status: 'scheduled',
                scheduledFor: dueAt,
                attemptedAt: null,
                nextRetryAt: null,
                error: null,
                providerErrorCode: null,
            })
            return yield* this.detailOf(updated)
        })
    }

    markPaid(
        input: BillingInvoiceMarkPaidInput
    ): Effect.Effect<
        BillingInvoiceDetail,
        | StorageFailure
        | BillingNotFoundError
        | BillingConflictError
        | BillingDependencyMissingError,
        | InvoiceRepository
        | ServiceClients
        | PlatformSecret
        | BillingAccountRepository
        | StripeProvider
    > {
        return Effect.gen({ self: this }, function* () {
            const stripe = yield* StripeProvider
            const invoice = yield* this.findInvoice(input.id)
            if (invoice.provider === 'stripe' && stripe.status().configured) {
                return yield* new BillingConflictError({
                    reason: 'Stripe is the payment authority for this invoice; the verified webhook marks it paid.',
                })
            }
            const paid = yield* this.markPaidInternal(
                invoice,
                'manual',
                input.note ?? 'Marked paid by an operator.'
            )
            return yield* this.detailOf(paid)
        })
    }

    voidInvoice(
        input: BillingInvoiceVoidInput
    ): Effect.Effect<
        BillingInvoiceDetail,
        StorageFailure | BillingNotFoundError | BillingConflictError,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InvoiceRepository
            const invoice = yield* this.findInvoice(input.id)
            if (!isOpenLike(invoice.status)) {
                return yield* new BillingConflictError({
                    reason: `This invoice is ${invoice.status}; it cannot be voided.`,
                })
            }
            const updated = yield* repository.updateInvoice(invoice.id, {
                status: 'void',
                voidedAt: new Date(),
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoice.id,
                })
            }
            yield* repository.insertEvent({
                invoiceId: invoice.id,
                fromStatus: invoice.status,
                toStatus: 'void',
                actor: 'manual',
                reason: input.reason,
            })
            yield* repository.updateDunning(invoice.id, ['scheduled'], {
                status: 'skipped',
                attemptedAt: new Date(),
                error: `Invoice voided: ${input.reason}`,
            })
            return yield* this.detailOf(updated)
        })
    }

    markUncollectible(
        input: BillingInvoiceMarkUncollectibleInput
    ): Effect.Effect<
        BillingInvoiceDetail,
        StorageFailure | BillingNotFoundError | BillingConflictError,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InvoiceRepository
            const invoice = yield* this.findInvoice(input.id)
            if (invoice.status !== 'open' && invoice.status !== 'past_due') {
                return yield* new BillingConflictError({
                    reason: `This invoice is ${invoice.status}; only an open or past-due invoice can be marked uncollectible.`,
                })
            }
            const updated = yield* repository.updateInvoice(invoice.id, {
                status: 'uncollectible',
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoice.id,
                })
            }
            yield* repository.insertEvent({
                invoiceId: invoice.id,
                fromStatus: invoice.status,
                toStatus: 'uncollectible',
                actor: 'manual',
                reason: input.reason,
            })
            yield* repository.updateDunning(invoice.id, ['scheduled'], {
                status: 'failed',
                attemptedAt: new Date(),
                error: input.reason,
            })
            return yield* this.detailOf(updated)
        })
    }

    retry(
        id: string
    ): Effect.Effect<
        BillingInvoiceDetail,
        | StorageFailure
        | BillingNotFoundError
        | BillingConflictError
        | BillingValidationError
        | BillingDependencyMissingError
        | BillingProviderError,
        | InvoiceRepository
        | ServiceClients
        | PlatformSecret
        | BillingAccountRepository
        | StripeProvider
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InvoiceRepository
            const stripe = yield* StripeProvider
            const invoice = yield* this.findInvoice(id)
            if (invoice.status !== 'open' && invoice.status !== 'past_due') {
                return yield* new BillingConflictError({
                    reason: `This invoice is ${invoice.status}; only an open or past-due invoice can be retried.`,
                })
            }
            const attemptNumber = yield* repository.nextDunningAttemptNumber(
                invoice.id
            )

            if (invoice.provider === 'manual') {
                const updated = yield* repository.updateInvoice(invoice.id, {
                    status: 'past_due',
                })
                if (updated === null) {
                    return yield* new BillingNotFoundError({
                        entity: 'invoice',
                        id: invoice.id,
                    })
                }
                yield* repository.insertDunning({
                    invoiceId: invoice.id,
                    attemptNumber,
                    status: 'skipped',
                    scheduledFor: null,
                    attemptedAt: new Date(),
                    nextRetryAt: null,
                    error: 'Manual/offline billing: no payment was attempted. Record the payment with mark-paid when it arrives.',
                    providerErrorCode: null,
                })
                yield* repository.insertEvent({
                    invoiceId: invoice.id,
                    fromStatus: invoice.status,
                    toStatus: 'past_due',
                    actor: 'manual',
                    reason: 'Retry requested on a manual invoice; no provider charge exists.',
                })
                return yield* this.detailOf(updated)
            }

            if (invoice.providerInvoiceId === null) {
                return yield* new BillingValidationError({
                    reason: 'This Stripe invoice has no provider invoice id to retry.',
                })
            }
            if (!stripe.status().configured) {
                return yield* new BillingDependencyMissingError({
                    dependency: 'STRIPE_SECRET_KEY',
                    reason: 'This invoice is billed through Stripe, but STRIPE_SECRET_KEY is not set.',
                })
            }
            const payment = yield* Effect.result(
                stripe.payInvoice(invoice.providerInvoiceId)
            )
            if (Result.isSuccess(payment)) {
                const paid = yield* this.markPaidInternal(
                    invoice,
                    'system',
                    'Provider payment succeeded on retry.'
                )
                return yield* this.detailOf(paid)
            }
            if (payment.failure instanceof BillingDependencyMissingError) {
                return yield* payment.failure
            }
            const now = new Date()
            const maxAttempts = envPositiveInt(
                'BILLING_DUNNING_MAX_ATTEMPTS',
                DUNNING_MAX_DEFAULT
            )
            const backoff =
                RETRY_BACKOFF_DAYS[
                    Math.min(attemptNumber - 1, RETRY_BACKOFF_DAYS.length - 1)
                ] ?? 7
            const nextRetryAt =
                attemptNumber < maxAttempts
                    ? new Date(now.getTime() + backoff * 24 * 60 * 60 * 1000)
                    : null
            const updated = yield* repository.updateInvoice(invoice.id, {
                status: 'past_due',
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoice.id,
                })
            }
            yield* repository.insertDunning({
                invoiceId: invoice.id,
                attemptNumber,
                status: 'failed',
                scheduledFor: null,
                attemptedAt: now,
                nextRetryAt,
                error:
                    payment.failure instanceof BillingProviderError
                        ? payment.failure.detail
                        : 'The provider refused the payment.',
                providerErrorCode: null,
            })
            yield* repository.insertEvent({
                invoiceId: invoice.id,
                fromStatus: invoice.status,
                toStatus: 'past_due',
                actor: 'manual',
                reason: `Provider payment retry ${String(attemptNumber)} failed.`,
            })
            return yield* this.detailOf(updated)
        })
    }

    exportCsv(
        id: string
    ): Effect.Effect<
        BillingFile,
        StorageFailure | BillingNotFoundError,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const detail = yield* this.get(id)
            const header = csvRow([
                'invoice_number',
                'status',
                'currency',
                'subtotal_minor',
                'tax_minor',
                'total_minor',
                'amount_paid_minor',
                'amount_due_minor',
                'period_start',
                'period_end',
                'issued_at',
                'due_at',
            ])
            const invoiceRow = csvRow([
                detail.number,
                detail.status,
                detail.currency,
                detail.subtotalMinor,
                detail.taxMinor,
                detail.totalMinor,
                detail.amountPaidMinor,
                detail.amountDueMinor,
                detail.periodStart,
                detail.periodEnd,
                detail.issuedAt,
                detail.dueAt,
            ])
            const lineHeader = csvRow([
                'line_kind',
                'description',
                'metric',
                'quantity',
                'unit',
                'unit_size',
                'unit_price_minor',
                'amount_minor',
                'currency',
                'project_id',
                'environment',
            ])
            const lineRows = detail.lines.map((line) =>
                csvRow([
                    line.kind,
                    line.description,
                    line.metric,
                    line.quantity,
                    line.unit,
                    line.unitSize,
                    line.unitPriceMinor,
                    line.amountMinor,
                    line.currency,
                    line.projectId,
                    line.environment,
                ])
            )
            return {
                filename: `invoice-${detail.number}.csv`,
                mediaType: 'text/csv',
                text: [header, invoiceRow, '', lineHeader, ...lineRows].join(
                    '\n'
                ),
            }
        })
    }

    applyStripeInvoiceEvent(event: {
        readonly id: string
        readonly type: string
        readonly data: {
            readonly object: Readonly<Record<string, unknown>>
        }
    }): Effect.Effect<
        BillingProviderEventResult,
        StorageFailure | BillingConflictError | BillingNotFoundError,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InvoiceRepository
            const object = event.data.object
            const providerInvoiceId = stringField(object, 'id')
            if (providerInvoiceId === null) {
                return ignored('The event names no provider invoice id.')
            }
            const invoice =
                yield* repository.findInvoiceByProviderId(providerInvoiceId)
            if (invoice === null) {
                return ignored(
                    'No local invoice matches the provider invoice id.'
                )
            }
            if (
                event.type !== 'invoice.paid' &&
                event.type !== 'invoice.payment_failed' &&
                event.type !== 'invoice.voided' &&
                event.type !== 'invoice.marked_uncollectible' &&
                event.type !== 'invoice.finalized'
            ) {
                return ignored(
                    `The billing module does not act on '${event.type}'.`
                )
            }
            if (event.type === 'invoice.paid') {
                if (invoice.status === 'paid') {
                    return ignored('The invoice was already marked paid.')
                }
                const paid = yield* this.markPaidInternal(
                    invoice,
                    'webhook',
                    'Stripe reported the invoice paid.'
                )
                return processed(`Marked invoice ${paid.number} paid.`)
            }

            const now = new Date()
            if (event.type === 'invoice.payment_failed') {
                if (invoice.status === 'paid' || invoice.status === 'void') {
                    return ignored('The invoice is terminal.')
                }
                yield* repository.updateInvoice(invoice.id, {
                    status: 'past_due',
                    providerInvoiceId,
                })
                yield* repository.insertEvent({
                    invoiceId: invoice.id,
                    fromStatus: invoice.status,
                    toStatus: 'past_due',
                    actor: 'webhook',
                    reason: 'Stripe reported the payment failed.',
                })
                const attemptNumber =
                    yield* repository.nextDunningAttemptNumber(invoice.id)
                yield* repository.insertDunning({
                    invoiceId: invoice.id,
                    attemptNumber,
                    status: 'failed',
                    scheduledFor: null,
                    attemptedAt: now,
                    nextRetryAt: null,
                    error: 'Stripe reported the payment failed.',
                    providerErrorCode: null,
                })
                return processed('Recorded the failed payment as past due.')
            }
            if (event.type === 'invoice.finalized') {
                if (invoice.status !== 'draft') {
                    return ignored('The invoice is not a draft.')
                }
                yield* repository.updateInvoice(invoice.id, {
                    status: 'open',
                    issuedAt: now,
                    providerInvoiceId,
                })
                yield* repository.insertEvent({
                    invoiceId: invoice.id,
                    fromStatus: 'draft',
                    toStatus: 'open',
                    actor: 'webhook',
                    reason: 'Stripe finalized the invoice.',
                })
                return processed('Opened the finalized invoice.')
            }
            if (event.type === 'invoice.voided') {
                if (!isOpenLike(invoice.status)) {
                    return ignored('The invoice is terminal.')
                }
                yield* repository.updateInvoice(invoice.id, {
                    status: 'void',
                    voidedAt: now,
                    providerInvoiceId,
                })
                yield* repository.insertEvent({
                    invoiceId: invoice.id,
                    fromStatus: invoice.status,
                    toStatus: 'void',
                    actor: 'webhook',
                    reason: 'Stripe voided the invoice.',
                })
                yield* repository.updateDunning(invoice.id, ['scheduled'], {
                    status: 'skipped',
                    attemptedAt: now,
                    error: 'Stripe voided the invoice.',
                })
                return processed('Voided the invoice.')
            }
            if (!isOpenLike(invoice.status)) {
                return ignored('The invoice is terminal.')
            }
            yield* repository.updateInvoice(invoice.id, {
                status: 'uncollectible',
                providerInvoiceId,
            })
            yield* repository.insertEvent({
                invoiceId: invoice.id,
                fromStatus: invoice.status,
                toStatus: 'uncollectible',
                actor: 'webhook',
                reason: 'Stripe marked the invoice uncollectible.',
            })
            return processed('Marked the invoice uncollectible.')
        })
    }

    private findInvoice(
        id: string
    ): Effect.Effect<
        BillingInvoiceRow,
        StorageFailure | BillingNotFoundError,
        InvoiceRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* InvoiceRepository
            const invoice = yield* repository.findInvoice(id)
            if (invoice === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id,
                })
            }
            return invoice
        })
    }

    private detailOf(
        invoice: BillingInvoiceRow
    ): Effect.Effect<
        BillingInvoiceDetail,
        StorageFailure,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* InvoiceRepository
            const [lines, events, dunning] = yield* Effect.all(
                [
                    repository.listLines(invoice.id),
                    repository.listEvents(invoice.id),
                    repository.listDunning(invoice.id),
                ] as const,
                { concurrency: 'unbounded' }
            )
            return toInvoiceDetail(invoice, lines, events, dunning)
        })
    }

    /**
     * Read, filter, rate and tax one period. Shared by preview and draft.
     */
    private compute(input: {
        readonly periodStart: string
        readonly periodEnd: string
        readonly taxRateBps?: number
    }): Effect.Effect<
        InvoiceComputation,
        StorageFailure | BillingNotFoundError | BillingValidationError,
        | InvoiceRepository
        | ServiceClients
        | PlatformSecret
        | BillingAccountRepository
        | CostAllocationRepository
        | BillingClientsPort
    > {
        return Effect.gen(function* () {
            const accounts = yield* BillingAccountRepository
            const costs = yield* CostAllocationRepository
            const clients = yield* BillingClientsPort
            const periodStart = parseIso(input.periodStart)
            const periodEnd = parseIso(input.periodEnd)
            if (periodStart === null || periodEnd === null) {
                return yield* new BillingValidationError({
                    reason: 'The invoice period must be two valid dates.',
                })
            }
            if (periodEnd <= periodStart) {
                return yield* new BillingValidationError({
                    reason: 'The invoice period must end after it starts.',
                })
            }
            const account = yield* accounts.findAccount()
            if (account === null) {
                return yield* new BillingNotFoundError({
                    entity: 'account',
                    id: 'current',
                })
            }
            const [sheet, centres, assignments, subscription] =
                yield* Effect.all(
                    [
                        costs.findActivePriceSheet(account.currency),
                        costs.listCostCentres(),
                        costs.listAssignments(),
                        accounts.findCurrentSubscription(),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

            const now = new Date()
            const window = meteringWindowFor(periodStart, now)
            const notChecked = new Set<string>()
            let buckets: readonly MeteringBucket[] = []
            let projectNames = new Map<string, string>()

            if (window === null) {
                notChecked.add('metering:retention')
            } else {
                const runtime = clients.bindEffect(
                    'runtime',
                    runtimeMeteringContract
                )
                const projects = clients.bindEffect('project', projectContract)
                const outcomes = newOutcomes<'metering' | 'projects'>()
                const [read, page] = yield* Effect.all(
                    [
                        attempt(
                            outcomes,
                            'metering',
                            runtime.get({ query: { range: window } })
                        ),
                        attempt(
                            outcomes,
                            'projects',
                            projects.list({ query: { limit: 100, offset: 0 } })
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )
                for (const source of outcomes.notChecked) {
                    notChecked.add(source)
                }
                for (const source of outcomes.denied) {
                    notChecked.add(source)
                }
                projectNames = new Map(
                    (page?.data ?? []).map((project) => [
                        project.id,
                        project.name,
                    ])
                )
                buckets =
                    read === null || page === null
                        ? []
                        : read.buckets.filter(
                              (bucket) =>
                                  projectNames.has(bucket.projectId) &&
                                  new Date(bucket.bucketStart) >= periodStart &&
                                  new Date(bucket.bucketStart) < periodEnd
                          )
            }

            const rated = rateShowback({
                buckets,
                rates: sheet?.rates ?? [],
                hasPriceSheet: sheet !== null,
                projects: [...projectNames].map(([id, name]) => ({
                    id,
                    name,
                })),
                costCentres: costCentreRatings(centres, assignments),
                groupBy: 'environment',
            })
            for (const reason of rated.reasons) {
                if (reason === 'storage:not_integrated') continue
                if (
                    reason === 'metering:no_samples' &&
                    (notChecked.has('metering') ||
                        notChecked.has('projects') ||
                        notChecked.has('metering:retention'))
                ) {
                    continue
                }
                notChecked.add(reason)
            }

            const lines: NewInvoiceLine[] = []
            const rateByMetric = new Map(
                (sheet?.rates ?? []).map((rate) => [rate.metric, rate])
            )
            for (const line of rated.lines) {
                const metrics: readonly {
                    readonly metric: BillingMetric
                    readonly quantity: number
                    readonly amount: number | null
                }[] = [
                    {
                        metric: 'cpu_core_seconds',
                        quantity: line.cpuCoreSeconds,
                        amount: line.cpuCostMinor,
                    },
                    {
                        metric: 'memory_byte_seconds',
                        quantity: line.memoryByteSeconds,
                        amount: line.memoryCostMinor,
                    },
                    {
                        metric: 'egress_bytes',
                        quantity: line.egressBytes,
                        amount: line.egressCostMinor,
                    },
                ]
                for (const metric of metrics) {
                    if (metric.amount === null || metric.quantity <= 0) continue
                    const rate = rateByMetric.get(metric.metric)
                    if (rate === undefined) continue
                    lines.push({
                        kind: 'usage',
                        description: `${line.label} · ${METRIC_LABEL[metric.metric]}`,
                        metric: metric.metric,
                        quantity: metric.quantity,
                        unit: rate.unit,
                        unitSize: rate.unitSize,
                        unitPriceMinor: rate.priceMinor,
                        amountMinor: metric.amount,
                        currency: account.currency,
                        projectId: line.projectId,
                        environment: line.environment,
                        costCentreId: line.costCentreId,
                        priceSheetId: sheet?.sheet.id ?? null,
                        priceSheetRateId: rate.id,
                    })
                }
            }

            let subscriptionPlanId: string | null = null
            if (subscription !== null) {
                subscriptionPlanId = subscription.planId
                const price = yield* costs.findPlanPrice(
                    subscription.planId,
                    account.currency,
                    'month'
                )
                if (price === null) {
                    notChecked.add(`plan_price:${subscription.planId}`)
                } else {
                    lines.push({
                        kind: 'subscription',
                        description: `${planNameOf(subscription.planId)} plan — monthly`,
                        metric: null,
                        quantity: 1,
                        unit: 'month',
                        unitSize: 1,
                        unitPriceMinor: price.amountMinor,
                        amountMinor: price.amountMinor,
                        currency: account.currency,
                        projectId: null,
                        environment: null,
                        costCentreId: null,
                        priceSheetId: null,
                        priceSheetRateId: null,
                    })
                }
            }

            const subtotalMinor = lines.reduce(
                (sum, line) => sum + line.amountMinor,
                0
            )
            const taxRateBps = account.taxExempt
                ? 0
                : (input.taxRateBps ?? account.taxRateBps)
            const tax = taxMinor(subtotalMinor, taxRateBps)
            if (tax > 0) {
                lines.push({
                    kind: 'tax',
                    description: `Tax at ${(taxRateBps / 100).toFixed(2)}%`,
                    metric: null,
                    quantity: 0,
                    unit: null,
                    unitSize: null,
                    unitPriceMinor: null,
                    amountMinor: tax,
                    currency: account.currency,
                    projectId: null,
                    environment: null,
                    costCentreId: null,
                    priceSheetId: null,
                    priceSheetRateId: null,
                })
            }
            const totalMinor = subtotalMinor + tax
            return {
                currency: account.currency,
                periodStart,
                periodEnd,
                subtotalMinor,
                taxMinor: tax,
                totalMinor,
                taxRateBps,
                lines,
                notChecked: [...notChecked].sort(),
                complete: notChecked.size === 0,
                priceSheetId: sheet?.sheet.id ?? null,
                billingAccountId: account.id,
                organizationId: account.organizationId,
                provider: account.provider,
                subscriptionPlanId,
            }
        })
    }

    private markPaidInternal(
        invoice: BillingInvoiceRow,
        actor: 'manual' | 'webhook' | 'system',
        reason: string
    ): Effect.Effect<
        BillingInvoiceRow,
        StorageFailure | BillingNotFoundError | BillingConflictError,
        | InvoiceRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* InvoiceRepository
            const accounts = yield* BillingAccountRepository
            if (!isOpenLike(invoice.status)) {
                return yield* new BillingConflictError({
                    reason: `This invoice is ${invoice.status}; it cannot be marked paid.`,
                })
            }
            const now = new Date()
            const updated = yield* repository.updateInvoice(invoice.id, {
                status: 'paid',
                amountPaidMinor: invoice.totalMinor,
                amountDueMinor: 0,
                paidAt: now,
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoice.id,
                })
            }
            yield* repository.updateDunning(
                invoice.id,
                ['scheduled', 'attempted'],
                {
                    status: 'succeeded',
                    attemptedAt: now,
                    nextRetryAt: null,
                    error: null,
                }
            )

            let activation = ''
            // The webhook path has no tenant ALS (it falls back to the default
            // organization), so activation must look the subscription up by the
            // invoice's account, not by the request's tenant.
            const current = yield* accounts.findCurrentSubscriptionForAccount(
                invoice.billingAccountId
            )
            const invoiceLines = yield* repository.listLines(invoice.id)
            const hasSubscriptionLine = invoiceLines.some(
                (line) => line.kind === 'subscription'
            )
            if (
                current !== null &&
                current.status === 'incomplete' &&
                hasSubscriptionLine
            ) {
                const periodEnd = new Date(now)
                periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1)
                yield* accounts.updateSubscription(current.id, {
                    status: 'active',
                    cancelAtPeriodEnd: false,
                    canceledAt: null,
                    currentPeriodStart: now,
                    currentPeriodEnd: periodEnd,
                })
                activation = ` Subscription ${current.planId} activated by offline payment.`
            }

            yield* repository.insertEvent({
                invoiceId: invoice.id,
                fromStatus: invoice.status,
                toStatus: 'paid',
                actor,
                reason: `${reason}${activation}`,
            })
            return updated
        })
    }
}

function isOpenLike(status: BillingInvoiceStatus): boolean {
    return status === 'draft' || status === 'open' || status === 'past_due'
}

function planNameOf(planId: string): string {
    const plan = PROJECT_PLAN_CATALOG.find((entry) => entry.id === planId)
    return plan?.name ?? planId
}

function stringField(
    source: Readonly<Record<string, unknown>>,
    key: string
): string | null {
    const value = source[key]
    return typeof value === 'string' && value !== '' ? value : null
}

export type InvoiceServiceShape = InvoiceServiceImpl

export class InvoiceService extends Context.Service<
    InvoiceService,
    InvoiceServiceShape
>()('bff/InvoiceService') {
    static readonly live = InvoiceServiceImpl
}
