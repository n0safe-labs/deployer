import { Context, Effect } from 'effect'

import type {
    IdentityBillingAccountRow,
    IdentityBillingCheckoutSessionRow,
    IdentityBillingPaymentMethodRow,
    IdentityBillingSubscriptionRow,
    IdentityBillingWebhookEventRow,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import type { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

export type BillingAccountRow = IdentityBillingAccountRow
export type BillingPaymentMethodRow = IdentityBillingPaymentMethodRow
export type BillingSubscriptionRow = IdentityBillingSubscriptionRow
export type BillingCheckoutSessionRow = IdentityBillingCheckoutSessionRow
export type BillingWebhookEventRow = IdentityBillingWebhookEventRow
export type BillingAccountStatus = BillingAccountRow['status']
export type BillingProvider = BillingAccountRow['provider']
export type BillingPaymentMethodType = BillingPaymentMethodRow['type']
export type BillingSubscriptionStatus = BillingSubscriptionRow['status']
export type BillingCheckoutStatus = BillingCheckoutSessionRow['status']
export type BillingWebhookStatus = BillingWebhookEventRow['status']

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
    readonly status?: BillingAccountStatus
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
    readonly findAccount: () => Effect.Effect<
        BillingAccountRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findAccountById: (
        id: string
    ) => Effect.Effect<
        BillingAccountRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findAccountByProviderCustomerId: (
        provider: BillingProvider,
        customerId: string
    ) => Effect.Effect<
        BillingAccountRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertAccount: (
        input: NewBillingAccount
    ) => Effect.Effect<
        BillingAccountRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateAccount: (
        id: string,
        patch: BillingAccountPatch
    ) => Effect.Effect<
        BillingAccountRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateAccountById: (
        id: string,
        patch: BillingAccountPatch
    ) => Effect.Effect<
        BillingAccountRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listPaymentMethods: (
        billingAccountId: string
    ) => Effect.Effect<
        readonly BillingPaymentMethodRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findPaymentMethodByProviderRef: (
        provider: BillingProvider,
        providerPaymentMethodId: string
    ) => Effect.Effect<
        BillingPaymentMethodRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertPaymentMethod: (
        input: NewPaymentMethod
    ) => Effect.Effect<
        BillingPaymentMethodRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updatePaymentMethod: (
        id: string,
        patch: PaymentMethodPatch
    ) => Effect.Effect<
        BillingPaymentMethodRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly deletePaymentMethodByProviderRef: (
        provider: BillingProvider,
        providerPaymentMethodId: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
    readonly findCurrentSubscription: () => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findLatestSubscription: () => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCurrentSubscriptionForAccount: (
        billingAccountId: string
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findSubscriptionByProviderId: (
        provider: BillingProvider,
        providerSubscriptionId: string
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertSubscription: (
        input: NewSubscription
    ) => Effect.Effect<
        BillingSubscriptionRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateSubscription: (
        id: string,
        patch: SubscriptionPatch
    ) => Effect.Effect<
        BillingSubscriptionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCheckoutById: (
        id: string
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCheckoutByIdempotencyKey: (
        idempotencyKey: string
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCheckoutByProviderSessionId: (
        provider: BillingProvider,
        providerSessionId: string
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertCheckout: (
        input: NewCheckout
    ) => Effect.Effect<
        BillingCheckoutSessionRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateCheckout: (
        id: string,
        patch: CheckoutPatch
    ) => Effect.Effect<
        BillingCheckoutSessionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertWebhookEvent: (
        input: NewWebhookEvent
    ) => Effect.Effect<
        RecordedWebhookEvent,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findWebhookEvent: (
        provider: 'stripe',
        providerEventId: string
    ) => Effect.Effect<
        BillingWebhookEventRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly markWebhookEvent: (
        id: string,
        status: BillingWebhookStatus,
        error: string | null
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
}

const accountPatchInput = (patch: BillingAccountPatch) => ({
    ...(patch.displayName === undefined
        ? {}
        : { displayName: patch.displayName }),
    ...(patch.billingEmail === undefined
        ? {}
        : { billingEmail: patch.billingEmail }),
    ...(patch.currency === undefined ? {} : { currency: patch.currency }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.providerCustomerId === undefined
        ? {}
        : { providerCustomerId: patch.providerCustomerId }),
    ...(patch.taxId === undefined ? {} : { taxId: patch.taxId }),
    ...(patch.taxRateBps === undefined ? {} : { taxRateBps: patch.taxRateBps }),
    ...(patch.taxExempt === undefined ? {} : { taxExempt: patch.taxExempt }),
    ...(patch.address === undefined ? {} : { address: { ...patch.address } }),
    ...(patch.metadata === undefined
        ? {}
        : { metadata: { ...patch.metadata } }),
})

const subscriptionPatchInput = (patch: SubscriptionPatch) => ({
    ...(patch.planId === undefined ? {} : { planId: patch.planId }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.provider === undefined ? {} : { provider: patch.provider }),
    ...(patch.providerSubscriptionId === undefined
        ? {}
        : { providerSubscriptionId: patch.providerSubscriptionId }),
    ...(patch.quantity === undefined ? {} : { quantity: patch.quantity }),
    ...(patch.currentPeriodStart === undefined
        ? {}
        : { currentPeriodStart: patch.currentPeriodStart }),
    ...(patch.currentPeriodEnd === undefined
        ? {}
        : { currentPeriodEnd: patch.currentPeriodEnd }),
    ...(patch.cancelAtPeriodEnd === undefined
        ? {}
        : { cancelAtPeriodEnd: patch.cancelAtPeriodEnd }),
    ...(patch.canceledAt === undefined ? {} : { canceledAt: patch.canceledAt }),
    ...(patch.trialEndsAt === undefined
        ? {}
        : { trialEndsAt: patch.trialEndsAt }),
})

const checkoutPatchInput = (patch: CheckoutPatch) => ({
    ...(patch.providerSessionId === undefined
        ? {}
        : { providerSessionId: patch.providerSessionId }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.url === undefined ? {} : { url: patch.url }),
    ...(patch.amountMinor === undefined
        ? {}
        : { amountMinor: patch.amountMinor }),
    ...(patch.expiresAt === undefined ? {} : { expiresAt: patch.expiresAt }),
    ...(patch.completedAt === undefined
        ? {}
        : { completedAt: patch.completedAt }),
    ...(patch.metadata === undefined
        ? {}
        : { metadata: { ...patch.metadata } }),
})

const paymentMethodPatchInput = (patch: PaymentMethodPatch) => ({
    ...(patch.brand === undefined ? {} : { brand: patch.brand }),
    ...(patch.last4 === undefined ? {} : { last4: patch.last4 }),
    ...(patch.expMonth === undefined ? {} : { expMonth: patch.expMonth }),
    ...(patch.expYear === undefined ? {} : { expYear: patch.expYear }),
    ...(patch.isDefault === undefined ? {} : { isDefault: patch.isDefault }),
})

/** The billing-account store adapter over identity's peer-only internal contract. */
export class BillingAccountRepository extends Context.Service<
    BillingAccountRepository,
    BillingAccountRepositoryShape
>()('bff/BillingAccountRepository') {
    static readonly live = class BillingAccountRepositoryImpl implements BillingAccountRepositoryShape {
        findAccount(): ReturnType<
            BillingAccountRepositoryShape['findAccount']
        > {
            return callIdentityInternal((client) =>
                client.findBillingAccount({
                    organizationId: currentOrganizationId(),
                })
            )
        }

        findAccountById(
            id: string
        ): ReturnType<BillingAccountRepositoryShape['findAccountById']> {
            return callIdentityInternal((client) =>
                client.findBillingAccountById({ id })
            )
        }

        findAccountByProviderCustomerId(
            provider: BillingProvider,
            customerId: string
        ): ReturnType<
            BillingAccountRepositoryShape['findAccountByProviderCustomerId']
        > {
            return callIdentityInternal((client) =>
                client.findBillingAccountByProviderCustomerId({
                    provider,
                    customerId,
                })
            )
        }

        insertAccount(
            input: NewBillingAccount
        ): ReturnType<BillingAccountRepositoryShape['insertAccount']> {
            return callIdentityInternal((client) =>
                client.insertBillingAccount({
                    organizationId: currentOrganizationId(),
                    input: {
                        ...input,
                        address: { ...input.address },
                        metadata: { ...input.metadata },
                    },
                })
            )
        }

        updateAccount(
            id: string,
            patch: BillingAccountPatch
        ): ReturnType<BillingAccountRepositoryShape['updateAccount']> {
            return callIdentityInternal((client) =>
                client.updateBillingAccount({
                    id,
                    organizationId: currentOrganizationId(),
                    patch: accountPatchInput(patch),
                })
            )
        }

        updateAccountById(
            id: string,
            patch: BillingAccountPatch
        ): ReturnType<BillingAccountRepositoryShape['updateAccountById']> {
            return callIdentityInternal((client) =>
                client.updateBillingAccountById({
                    id,
                    patch: accountPatchInput(patch),
                })
            )
        }

        listPaymentMethods(
            billingAccountId: string
        ): ReturnType<BillingAccountRepositoryShape['listPaymentMethods']> {
            return callIdentityInternal((client) =>
                client
                    .listBillingPaymentMethods({ billingAccountId })
                    .pipe(Effect.map((result) => result.methods))
            )
        }

        findPaymentMethodByProviderRef(
            provider: BillingProvider,
            providerPaymentMethodId: string
        ): ReturnType<
            BillingAccountRepositoryShape['findPaymentMethodByProviderRef']
        > {
            return callIdentityInternal((client) =>
                client.findBillingPaymentMethodByProviderRef({
                    provider,
                    providerPaymentMethodId,
                })
            )
        }

        insertPaymentMethod(
            input: NewPaymentMethod
        ): ReturnType<BillingAccountRepositoryShape['insertPaymentMethod']> {
            return callIdentityInternal((client) =>
                client.insertBillingPaymentMethod({ ...input })
            )
        }

        updatePaymentMethod(
            id: string,
            patch: PaymentMethodPatch
        ): ReturnType<BillingAccountRepositoryShape['updatePaymentMethod']> {
            return callIdentityInternal((client) =>
                client.updateBillingPaymentMethod({
                    id,
                    patch: paymentMethodPatchInput(patch),
                })
            )
        }

        deletePaymentMethodByProviderRef(
            provider: BillingProvider,
            providerPaymentMethodId: string
        ): ReturnType<
            BillingAccountRepositoryShape['deletePaymentMethodByProviderRef']
        > {
            return callIdentityInternal((client) =>
                client
                    .deleteBillingPaymentMethodByProviderRef({
                        provider,
                        providerPaymentMethodId,
                    })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }

        findCurrentSubscription(): ReturnType<
            BillingAccountRepositoryShape['findCurrentSubscription']
        > {
            return callIdentityInternal((client) =>
                client.findCurrentBillingSubscription({
                    organizationId: currentOrganizationId(),
                })
            )
        }

        findLatestSubscription(): ReturnType<
            BillingAccountRepositoryShape['findLatestSubscription']
        > {
            return callIdentityInternal((client) =>
                client.findLatestBillingSubscription({
                    organizationId: currentOrganizationId(),
                })
            )
        }

        findCurrentSubscriptionForAccount(
            billingAccountId: string
        ): ReturnType<
            BillingAccountRepositoryShape['findCurrentSubscriptionForAccount']
        > {
            return callIdentityInternal((client) =>
                client.findBillingSubscriptionForAccount({ billingAccountId })
            )
        }

        findSubscriptionByProviderId(
            provider: BillingProvider,
            providerSubscriptionId: string
        ): ReturnType<
            BillingAccountRepositoryShape['findSubscriptionByProviderId']
        > {
            return callIdentityInternal((client) =>
                client.findBillingSubscriptionByProviderId({
                    provider,
                    providerSubscriptionId,
                })
            )
        }

        insertSubscription(
            input: NewSubscription
        ): ReturnType<BillingAccountRepositoryShape['insertSubscription']> {
            return callIdentityInternal((client) =>
                client.insertBillingSubscription({ ...input })
            )
        }

        updateSubscription(
            id: string,
            patch: SubscriptionPatch
        ): ReturnType<BillingAccountRepositoryShape['updateSubscription']> {
            return callIdentityInternal((client) =>
                client.updateBillingSubscription({
                    id,
                    patch: subscriptionPatchInput(patch),
                })
            )
        }

        findCheckoutById(
            id: string
        ): ReturnType<BillingAccountRepositoryShape['findCheckoutById']> {
            return callIdentityInternal((client) =>
                client.findBillingCheckoutById({
                    id,
                    organizationId: currentOrganizationId(),
                })
            )
        }

        findCheckoutByIdempotencyKey(
            idempotencyKey: string
        ): ReturnType<
            BillingAccountRepositoryShape['findCheckoutByIdempotencyKey']
        > {
            return callIdentityInternal((client) =>
                client.findBillingCheckoutByIdempotencyKey({
                    idempotencyKey,
                    organizationId: currentOrganizationId(),
                })
            )
        }

        findCheckoutByProviderSessionId(
            provider: BillingProvider,
            providerSessionId: string
        ): ReturnType<
            BillingAccountRepositoryShape['findCheckoutByProviderSessionId']
        > {
            return callIdentityInternal((client) =>
                client.findBillingCheckoutByProviderSessionId({
                    provider,
                    providerSessionId,
                })
            )
        }

        insertCheckout(
            input: NewCheckout
        ): ReturnType<BillingAccountRepositoryShape['insertCheckout']> {
            return callIdentityInternal((client) =>
                client.insertBillingCheckout({
                    organizationId: currentOrganizationId(),
                    input: {
                        ...input,
                        metadata: { ...input.metadata },
                    },
                })
            )
        }

        updateCheckout(
            id: string,
            patch: CheckoutPatch
        ): ReturnType<BillingAccountRepositoryShape['updateCheckout']> {
            return callIdentityInternal((client) =>
                client.updateBillingCheckout({
                    id,
                    patch: checkoutPatchInput(patch),
                })
            )
        }

        insertWebhookEvent(
            input: NewWebhookEvent
        ): ReturnType<BillingAccountRepositoryShape['insertWebhookEvent']> {
            return callIdentityInternal((client) =>
                client.insertBillingWebhookEvent({
                    ...input,
                    payload: { ...input.payload },
                })
            )
        }

        findWebhookEvent(
            provider: 'stripe',
            providerEventId: string
        ): ReturnType<BillingAccountRepositoryShape['findWebhookEvent']> {
            return callIdentityInternal((client) =>
                client.findBillingWebhookEvent({
                    provider,
                    providerEventId,
                })
            )
        }

        markWebhookEvent(
            id: string,
            status: BillingWebhookStatus,
            error: string | null
        ): ReturnType<BillingAccountRepositoryShape['markWebhookEvent']> {
            return callIdentityInternal((client) =>
                client
                    .markBillingWebhookEvent({ id, status, error })
                    .pipe(Effect.asVoid)
            )
        }
    }
}
