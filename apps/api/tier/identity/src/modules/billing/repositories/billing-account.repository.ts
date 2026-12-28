import { and, asc, desc, eq, ne } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    billingAccount,
    type BillingAccountRow,
    type BillingCheckoutSessionRow,
    type BillingCheckoutStatus,
    type BillingPaymentMethodRow,
    type BillingPaymentMethodType,
    type BillingProvider,
    type BillingSubscriptionRow,
    type BillingSubscriptionStatus,
    type BillingWebhookEventRow,
    type BillingWebhookStatus,
    billingCheckoutSession,
    billingPaymentMethod,
    billingSubscription,
    billingWebhookEvent,
} from '@deployer/schema/global/billing/account'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The commercial account store: the account, its payment methods, the current
 * subscription, checkout hand-offs and the provider webhook ledger.
 *
 * ── WHY PROVIDER-ID LOOKUPS ARE NOT TENANT-SCOPED ──────────────────────────
 * A provider webhook has no browser session and no tenant cookie: the only
 * identity it carries is the provider's own object id. The webhook path
 * therefore looks a row up by `provider_customer_id`,
 * `provider_subscription_id`, `provider_session_id` or `provider_invoice_id`,
 * and the row itself supplies the organization every later write is attributed
 * to. Every read that starts from a tenant request stays scoped here.
 *
 * ── WHY NOTHING CARD-SHAPED IS WRITTEN ─────────────────────────────────────
 * The payment-method row is a pointer plus display fields: the provider's pm_
 * id, brand, last4 and expiry. A PAN or CVC never reaches this repository, so
 * no bug here can persist one.
 */

export type NewBillingAccount = {
    readonly displayName: string
    readonly billingEmail: string | null
    readonly currency: string
    readonly provider: BillingProvider
    readonly taxId: string | null
    readonly taxRateBps: number
    readonly taxExempt: boolean
    readonly address: Readonly<Record<string, unknown>>
    readonly metadata: Readonly<Record<string, unknown>>
}

export type BillingAccountPatch = {
    readonly displayName?: string
    readonly billingEmail?: string | null
    readonly currency?: string
    readonly status?: BillingAccountRow['status']
    readonly providerCustomerId?: string | null
    readonly taxId?: string | null
    readonly taxRateBps?: number
    readonly taxExempt?: boolean
    readonly address?: Readonly<Record<string, unknown>>
    readonly metadata?: Readonly<Record<string, unknown>>
}

export type NewSubscription = {
    readonly organizationId: string
    readonly billingAccountId: string
    readonly planId: string
    readonly status: BillingSubscriptionStatus
    readonly provider: BillingProvider
    readonly providerSubscriptionId: string | null
    readonly quantity: number
    readonly currentPeriodStart: Date | null
    readonly currentPeriodEnd: Date | null
    readonly cancelAtPeriodEnd: boolean
    readonly canceledAt: Date | null
    readonly trialEndsAt: Date | null
}

export type SubscriptionPatch = {
    readonly planId?: string
    readonly status?: BillingSubscriptionStatus
    readonly provider?: BillingProvider
    readonly providerSubscriptionId?: string | null
    readonly quantity?: number
    readonly currentPeriodStart?: Date | null
    readonly currentPeriodEnd?: Date | null
    readonly cancelAtPeriodEnd?: boolean
    readonly canceledAt?: Date | null
    readonly trialEndsAt?: Date | null
}

export type NewCheckout = {
    readonly billingAccountId: string
    readonly planId: string
    readonly provider: BillingProvider
    readonly providerSessionId: string | null
    readonly status: BillingCheckoutStatus
    readonly url: string | null
    readonly amountMinor: number | null
    readonly currency: string
    readonly idempotencyKey: string
    readonly expiresAt: Date | null
    readonly metadata: Readonly<Record<string, unknown>>
}

export type CheckoutPatch = {
    readonly providerSessionId?: string | null
    readonly status?: BillingCheckoutStatus
    readonly url?: string | null
    readonly amountMinor?: number | null
    readonly expiresAt?: Date | null
    readonly completedAt?: Date | null
    readonly metadata?: Readonly<Record<string, unknown>>
}

export type NewPaymentMethod = {
    readonly billingAccountId: string
    readonly provider: BillingProvider
    readonly providerPaymentMethodId: string | null
    readonly type: BillingPaymentMethodType
    readonly brand: string | null
    readonly last4: string | null
    readonly expMonth: number | null
    readonly expYear: number | null
    readonly isDefault: boolean
}

export type PaymentMethodPatch = {
    readonly brand?: string | null
    readonly last4?: string | null
    readonly expMonth?: number | null
    readonly expYear?: number | null
    readonly isDefault?: boolean
}

export type NewWebhookEvent = {
    readonly provider: 'stripe'
    readonly providerEventId: string
    readonly eventType: string
    readonly payload: Readonly<Record<string, unknown>>
}

export type RecordedWebhookEvent = {
    readonly row: BillingWebhookEventRow
    readonly inserted: boolean
}

export type BillingAccountRepositoryShape = {
    readonly findAccount: (
        organizationId: string
    ) => Effect.Effect<BillingAccountRow | null, StorageFailure, DatabasePort>
    readonly findAccountById: (
        id: string
    ) => Effect.Effect<BillingAccountRow | null, StorageFailure, DatabasePort>
    readonly findAccountByProviderCustomerId: (
        provider: BillingProvider,
        customerId: string
    ) => Effect.Effect<BillingAccountRow | null, StorageFailure, DatabasePort>
    readonly insertAccount: (
        organizationId: string,
        input: NewBillingAccount
    ) => Effect.Effect<BillingAccountRow, StorageFailure, DatabasePort>
    readonly updateAccount: (
        id: string,
        organizationId: string,
        patch: BillingAccountPatch
    ) => Effect.Effect<BillingAccountRow | null, StorageFailure, DatabasePort>
    /**
     * Update by id only, for the webhook path.
     *
     * The webhook has no tenant session; it resolved this account through the
     * provider's customer id, which is the evidence that the row is the right
     * one. Tenant callers use `updateAccount`, which is organization-scoped.
     */
    readonly updateAccountById: (
        id: string,
        patch: BillingAccountPatch
    ) => Effect.Effect<BillingAccountRow | null, StorageFailure, DatabasePort>

    readonly listPaymentMethods: (
        billingAccountId: string
    ) => Effect.Effect<
        readonly BillingPaymentMethodRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findPaymentMethodByProviderRef: (
        provider: BillingProvider,
        providerPaymentMethodId: string
    ) => Effect.Effect<
        BillingPaymentMethodRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertPaymentMethod: (
        input: NewPaymentMethod
    ) => Effect.Effect<BillingPaymentMethodRow, StorageFailure, DatabasePort>
    readonly updatePaymentMethod: (
        id: string,
        patch: PaymentMethodPatch
    ) => Effect.Effect<
        BillingPaymentMethodRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly deletePaymentMethodByProviderRef: (
        provider: BillingProvider,
        providerPaymentMethodId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>

    readonly findCurrentSubscription: (
        organizationId: string
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        DatabasePort
    >
    /** The newest row in ANY state, including canceled, for the resume guard. */
    readonly findLatestSubscription: (
        organizationId: string
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findCurrentSubscriptionForAccount: (
        billingAccountId: string
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findSubscriptionByProviderId: (
        provider: BillingProvider,
        providerSubscriptionId: string
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertSubscription: (
        input: NewSubscription
    ) => Effect.Effect<BillingSubscriptionRow, StorageFailure, DatabasePort>
    readonly updateSubscription: (
        id: string,
        patch: SubscriptionPatch
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        DatabasePort
    >

    readonly findCheckoutById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findCheckoutByIdempotencyKey: (
        idempotencyKey: string,
        organizationId: string
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findCheckoutByProviderSessionId: (
        provider: BillingProvider,
        providerSessionId: string
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertCheckout: (
        organizationId: string,
        input: NewCheckout
    ) => Effect.Effect<BillingCheckoutSessionRow, StorageFailure, DatabasePort>
    readonly updateCheckout: (
        id: string,
        patch: CheckoutPatch
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        DatabasePort
    >

    readonly insertWebhookEvent: (
        input: NewWebhookEvent
    ) => Effect.Effect<RecordedWebhookEvent, StorageFailure, DatabasePort>
    readonly findWebhookEvent: (
        provider: 'stripe',
        providerEventId: string
    ) => Effect.Effect<
        BillingWebhookEventRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly markWebhookEvent: (
        id: string,
        status: BillingWebhookStatus,
        error: string | null
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

const findAccount: BillingAccountRepositoryShape['findAccount'] = (
    organizationId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(billingAccount)
                    .where(eq(billingAccount.organizationId, organizationId))
                    .limit(1)
                return row ?? null
            })
        )
    })

const findAccountById: BillingAccountRepositoryShape['findAccountById'] = (
    id
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(billingAccount)
                    .where(eq(billingAccount.id, id))
                    .limit(1)
                return row ?? null
            })
        )
    })

const findAccountByProviderCustomerId: BillingAccountRepositoryShape['findAccountByProviderCustomerId'] =
    (provider, customerId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingAccount)
                        .where(
                            and(
                                eq(billingAccount.provider, provider),
                                eq(
                                    billingAccount.providerCustomerId,
                                    customerId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })

const insertAccount: BillingAccountRepositoryShape['insertAccount'] = (
    organizationId,
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(billingAccount)
                    .values({
                        organizationId,
                        displayName: input.displayName,
                        billingEmail: input.billingEmail,
                        currency: input.currency,
                        provider: input.provider,
                        taxId: input.taxId,
                        taxRateBps: input.taxRateBps,
                        taxExempt: input.taxExempt,
                        address: { ...input.address },
                        metadata: { ...input.metadata },
                    })
                    .returning()
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'insert billing account returned no row'
                            ),
                        })
                    )
                }
                return row
            })
        )
    })

const updateAccount: BillingAccountRepositoryShape['updateAccount'] = (
    id,
    organizationId,
    patch
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(billingAccount)
                    .set({
                        ...patch,
                        ...(patch.address === undefined
                            ? {}
                            : { address: { ...patch.address } }),
                        ...(patch.metadata === undefined
                            ? {}
                            : { metadata: { ...patch.metadata } }),
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(billingAccount.id, id),
                            eq(billingAccount.organizationId, organizationId)
                        )
                    )
                    .returning()
                return row ?? null
            })
        )
    })

const updateAccountById: BillingAccountRepositoryShape['updateAccountById'] = (
    id,
    patch
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(billingAccount)
                    .set({
                        ...patch,
                        ...(patch.address === undefined
                            ? {}
                            : { address: { ...patch.address } }),
                        ...(patch.metadata === undefined
                            ? {}
                            : { metadata: { ...patch.metadata } }),
                        updatedAt: new Date(),
                    })
                    .where(eq(billingAccount.id, id))
                    .returning()
                return row ?? null
            })
        )
    })

const listPaymentMethods: BillingAccountRepositoryShape['listPaymentMethods'] =
    (billingAccountId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(billingPaymentMethod)
                    .where(
                        eq(
                            billingPaymentMethod.billingAccountId,
                            billingAccountId
                        )
                    )
                    .orderBy(
                        desc(billingPaymentMethod.isDefault),
                        asc(billingPaymentMethod.createdAt)
                    )
            )
        })

const findPaymentMethodByProviderRef: BillingAccountRepositoryShape['findPaymentMethodByProviderRef'] =
    (provider, providerPaymentMethodId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingPaymentMethod)
                        .where(
                            and(
                                eq(billingPaymentMethod.provider, provider),
                                eq(
                                    billingPaymentMethod.providerPaymentMethodId,
                                    providerPaymentMethodId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })

const insertPaymentMethod: BillingAccountRepositoryShape['insertPaymentMethod'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .insert(billingPaymentMethod)
                        .values({
                            billingAccountId: input.billingAccountId,
                            provider: input.provider,
                            providerPaymentMethodId:
                                input.providerPaymentMethodId,
                            type: input.type,
                            brand: input.brand,
                            last4: input.last4,
                            expMonth: input.expMonth,
                            expYear: input.expYear,
                            isDefault: input.isDefault,
                        })
                        .returning()
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'insert payment method returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })

const updatePaymentMethod: BillingAccountRepositoryShape['updatePaymentMethod'] =
    (id, patch) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(billingPaymentMethod)
                        .set({ ...patch, updatedAt: new Date() })
                        .where(eq(billingPaymentMethod.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })

const deletePaymentMethodByProviderRef: BillingAccountRepositoryShape['deletePaymentMethodByProviderRef'] =
    (provider, providerPaymentMethodId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .delete(billingPaymentMethod)
                        .where(
                            and(
                                eq(billingPaymentMethod.provider, provider),
                                eq(
                                    billingPaymentMethod.providerPaymentMethodId,
                                    providerPaymentMethodId
                                )
                            )
                        )
                        .returning({ id: billingPaymentMethod.id })
                    return rows.length > 0
                })
            )
        })

const findCurrentSubscription: BillingAccountRepositoryShape['findCurrentSubscription'] =
    (organizationId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingSubscription)
                        .where(
                            and(
                                eq(
                                    billingSubscription.organizationId,
                                    organizationId
                                ),
                                ne(billingSubscription.status, 'canceled')
                            )
                        )
                        .orderBy(desc(billingSubscription.createdAt))
                        .limit(1)
                    return row ?? null
                })
            )
        })

const findLatestSubscription: BillingAccountRepositoryShape['findLatestSubscription'] =
    (organizationId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingSubscription)
                        .where(
                            eq(
                                billingSubscription.organizationId,
                                organizationId
                            )
                        )
                        .orderBy(desc(billingSubscription.createdAt))
                        .limit(1)
                    return row ?? null
                })
            )
        })

const findCurrentSubscriptionForAccount: BillingAccountRepositoryShape['findCurrentSubscriptionForAccount'] =
    (billingAccountId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingSubscription)
                        .where(
                            and(
                                eq(
                                    billingSubscription.billingAccountId,
                                    billingAccountId
                                ),
                                ne(billingSubscription.status, 'canceled')
                            )
                        )
                        .orderBy(desc(billingSubscription.createdAt))
                        .limit(1)
                    return row ?? null
                })
            )
        })

const findSubscriptionByProviderId: BillingAccountRepositoryShape['findSubscriptionByProviderId'] =
    (provider, providerSubscriptionId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingSubscription)
                        .where(
                            and(
                                eq(billingSubscription.provider, provider),
                                eq(
                                    billingSubscription.providerSubscriptionId,
                                    providerSubscriptionId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })

const insertSubscription: BillingAccountRepositoryShape['insertSubscription'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .insert(billingSubscription)
                        .values({
                            billingAccountId: input.billingAccountId,
                            organizationId: input.organizationId,
                            planId: input.planId,
                            status: input.status,
                            provider: input.provider,
                            providerSubscriptionId:
                                input.providerSubscriptionId,
                            quantity: input.quantity,
                            currentPeriodStart: input.currentPeriodStart,
                            currentPeriodEnd: input.currentPeriodEnd,
                            cancelAtPeriodEnd: input.cancelAtPeriodEnd,
                            canceledAt: input.canceledAt,
                            trialEndsAt: input.trialEndsAt,
                        })
                        .returning()
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'insert subscription returned no row'
                                ),
                            })
                        )
                    }
                    return row
                })
            )
        })

const updateSubscription: BillingAccountRepositoryShape['updateSubscription'] =
    (id, patch) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(billingSubscription)
                        .set({ ...patch, updatedAt: new Date() })
                        .where(eq(billingSubscription.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })

const findCheckoutById: BillingAccountRepositoryShape['findCheckoutById'] = (
    id,
    organizationId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(billingCheckoutSession)
                    .where(
                        and(
                            eq(billingCheckoutSession.id, id),
                            eq(
                                billingCheckoutSession.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    })

const findCheckoutByIdempotencyKey: BillingAccountRepositoryShape['findCheckoutByIdempotencyKey'] =
    (idempotencyKey, organizationId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingCheckoutSession)
                        .where(
                            and(
                                eq(
                                    billingCheckoutSession.organizationId,
                                    organizationId
                                ),
                                eq(
                                    billingCheckoutSession.idempotencyKey,
                                    idempotencyKey
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })

const findCheckoutByProviderSessionId: BillingAccountRepositoryShape['findCheckoutByProviderSessionId'] =
    (provider, providerSessionId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(billingCheckoutSession)
                        .where(
                            and(
                                eq(billingCheckoutSession.provider, provider),
                                eq(
                                    billingCheckoutSession.providerSessionId,
                                    providerSessionId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })

const insertCheckout: BillingAccountRepositoryShape['insertCheckout'] = (
    organizationId,
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(billingCheckoutSession)
                    .values({
                        billingAccountId: input.billingAccountId,
                        organizationId,
                        planId: input.planId,
                        provider: input.provider,
                        providerSessionId: input.providerSessionId,
                        status: input.status,
                        url: input.url,
                        amountMinor: input.amountMinor,
                        currency: input.currency,
                        idempotencyKey: input.idempotencyKey,
                        expiresAt: input.expiresAt,
                        metadata: { ...input.metadata },
                    })
                    .returning()
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'insert checkout session returned no row'
                            ),
                        })
                    )
                }
                return row
            })
        )
    })

const updateCheckout: BillingAccountRepositoryShape['updateCheckout'] = (
    id,
    patch
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(billingCheckoutSession)
                    .set({
                        ...patch,
                        ...(patch.metadata === undefined
                            ? {}
                            : { metadata: { ...patch.metadata } }),
                        updatedAt: new Date(),
                    })
                    .where(eq(billingCheckoutSession.id, id))
                    .returning()
                return row ?? null
            })
        )
    })

const insertWebhookEvent: BillingAccountRepositoryShape['insertWebhookEvent'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [inserted] = yield* db
                        .insert(billingWebhookEvent)
                        .values({
                            provider: input.provider,
                            providerEventId: input.providerEventId,
                            eventType: input.eventType,
                            payload: { ...input.payload },
                            signatureVerified: true,
                            status: 'received',
                        })
                        .onConflictDoNothing({
                            target: [
                                billingWebhookEvent.provider,
                                billingWebhookEvent.providerEventId,
                            ],
                        })
                        .returning()
                    if (inserted !== undefined) {
                        return { row: inserted, inserted: true }
                    }
                    const [existing] = yield* db
                        .select()
                        .from(billingWebhookEvent)
                        .where(
                            and(
                                eq(
                                    billingWebhookEvent.provider,
                                    input.provider
                                ),
                                eq(
                                    billingWebhookEvent.providerEventId,
                                    input.providerEventId
                                )
                            )
                        )
                        .limit(1)
                    if (existing === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'webhook event conflict returned no row'
                                ),
                            })
                        )
                    }
                    return { row: existing, inserted: false }
                })
            )
        })

const findWebhookEvent: BillingAccountRepositoryShape['findWebhookEvent'] = (
    provider,
    providerEventId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(billingWebhookEvent)
                    .where(
                        and(
                            eq(billingWebhookEvent.provider, provider),
                            eq(
                                billingWebhookEvent.providerEventId,
                                providerEventId
                            )
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    })

const markWebhookEvent: BillingAccountRepositoryShape['markWebhookEvent'] = (
    id,
    status,
    error
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        yield* storage(database, (db) =>
            Effect.gen(function* () {
                yield* db
                    .update(billingWebhookEvent)
                    .set({
                        status,
                        error,
                        processedAt:
                            status === 'processed' || status === 'ignored'
                                ? new Date()
                                : null,
                    })
                    .where(eq(billingWebhookEvent.id, id))
            })
        ).pipe(Effect.asVoid)
    })

export class BillingAccountRepository extends Context.Service<
    BillingAccountRepository,
    BillingAccountRepositoryShape
>()('identity/BillingAccountRepository') {
    static readonly live = class BillingAccountRepositoryImpl implements BillingAccountRepositoryShape {
        findAccount = findAccount
        findAccountById = findAccountById
        findAccountByProviderCustomerId = findAccountByProviderCustomerId
        insertAccount = insertAccount
        updateAccount = updateAccount
        updateAccountById = updateAccountById
        listPaymentMethods = listPaymentMethods
        findPaymentMethodByProviderRef = findPaymentMethodByProviderRef
        insertPaymentMethod = insertPaymentMethod
        updatePaymentMethod = updatePaymentMethod
        deletePaymentMethodByProviderRef = deletePaymentMethodByProviderRef
        findCurrentSubscription = findCurrentSubscription
        findLatestSubscription = findLatestSubscription
        findCurrentSubscriptionForAccount = findCurrentSubscriptionForAccount
        findSubscriptionByProviderId = findSubscriptionByProviderId
        insertSubscription = insertSubscription
        updateSubscription = updateSubscription
        findCheckoutById = findCheckoutById
        findCheckoutByIdempotencyKey = findCheckoutByIdempotencyKey
        findCheckoutByProviderSessionId = findCheckoutByProviderSessionId
        insertCheckout = insertCheckout
        updateCheckout = updateCheckout
        insertWebhookEvent = insertWebhookEvent
        findWebhookEvent = findWebhookEvent
        markWebhookEvent = markWebhookEvent
    }
}
