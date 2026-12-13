import { desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    billingInvoiceArtifact,
    type BillingInvoiceArtifactRow,
} from '@deployer/schema/global/billing/invoice-artifact'
import {
    billingPlanChange,
    type BillingPlanChangeProvider,
    type BillingPlanChangeRow,
} from '@deployer/schema/global/billing/plan-change'
import {
    appConfig,
    platformPlans,
} from '@deployer/schema/global/platform/app-config'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

/**
 * The D07 self-serve store: applied plan changes, stored invoice PDF
 * artifacts, the seller-identity `app_config` reads, and the stored plan
 * limits (`platform_plans`) a downgrade is checked against.
 *
 * ── WHY PLAN LIMITS ARE READ FROM `platform_plans`, NOT THE CATALOGUE ──────
 * The seed catalogue in contracts-entities is what the migration writes;
 * operators may edit the rows afterwards. A refusal must name the limit the
 * platform actually enforces, so this repository reads the row. The same
 * reason plan prices come from `billing_plan_price` rows: a plan the
 * operator has not priced is not sold, whatever a hardcoded list says.
 *
 * ── WHY THE SELLER IDENTITY IS `app_config`, NOT A NEW TABLE ───────────────
 * There is exactly one seller (the installation operator) and three scalar
 * values (name, tax id, address). The platform already keeps such runtime
 * settings in `app_config` (`authz.killSwitch`, managed-web keys); a new
 * table for three scalars would be a second settings system. The PDF
 * renderer reads the documented keys and refuses by name when one is unset.
 */

export type NewPlanChange = {
    readonly organizationId: string
    readonly billingAccountId: string
    readonly fromPlanId: string | null
    readonly toPlanId: string
    readonly fromSeats: number
    readonly toSeats: number
    readonly proratedChargeMinor: number
    readonly currency: string
    readonly effectiveAt: Date
    readonly provider: BillingPlanChangeProvider
    readonly auditRef: string | null
    readonly actorUserId: string | null
    readonly actorLabel: string | null
}

export type NewInvoiceArtifact = {
    readonly organizationId: string
    readonly billingAccountId: string
    readonly invoiceId: string
    readonly number: string
    readonly filename: string
    readonly byteLength: number
    readonly sha256: string
    readonly content: Buffer
    readonly sellerTaxId: string
    readonly buyerTaxId: string
}

export type PlanLimitsRow = {
    readonly seats: number
    readonly services: number
    readonly storageBytes: number
}

export type SelfServeRepositoryShape = {
    readonly findPlanLimits: (
        planId: string
    ) => Effect.Effect<PlanLimitsRow | null, StorageFailure, DatabasePort>
    readonly listPlanChanges: (input: {
        readonly offset: number
        readonly limit: number
    }) => Effect.Effect<
        {
            readonly rows: readonly BillingPlanChangeRow[]
            readonly total: number
        },
        StorageFailure,
        DatabasePort
    >
    readonly insertPlanChange: (
        input: NewPlanChange
    ) => Effect.Effect<BillingPlanChangeRow, StorageFailure, DatabasePort>
    readonly findAppConfigValue: (
        key: string
    ) => Effect.Effect<string | null, StorageFailure, DatabasePort>
    readonly findInvoiceArtifactByInvoiceId: (
        invoiceId: string
    ) => Effect.Effect<
        BillingInvoiceArtifactRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertInvoiceArtifact: (
        input: NewInvoiceArtifact
    ) => Effect.Effect<BillingInvoiceArtifactRow, StorageFailure, DatabasePort>
}

const findPlanLimits: SelfServeRepositoryShape['findPlanLimits'] = (planId) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .select({
                    seats: platformPlans.seats,
                    services: platformPlans.services,
                    storageBytes: platformPlans.storageBytes,
                })
                .from(platformPlans)
                .where(eq(platformPlans.id, planId))
                .limit(1)
            return row ?? null
        })
    })

const listPlanChanges: SelfServeRepositoryShape['listPlanChanges'] = (input) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const where = eq(
                billingPlanChange.organizationId,
                currentOrganizationId()
            )
            const [countRow] = await db
                .select({ total: sql<number>`count(*)::int` })
                .from(billingPlanChange)
                .where(where)
            const rows = await db
                .select()
                .from(billingPlanChange)
                .where(where)
                .orderBy(
                    desc(billingPlanChange.createdAt),
                    desc(billingPlanChange.id)
                )
                .limit(input.limit)
                .offset(input.offset)
            return { rows, total: countRow?.total ?? 0 }
        })
    })

const insertPlanChange: SelfServeRepositoryShape['insertPlanChange'] = (
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .insert(billingPlanChange)
                .values({ ...input })
                .returning()
            if (row === undefined) {
                throw new Error('insert billing plan change returned no row')
            }
            return row
        })
    })

const findAppConfigValue: SelfServeRepositoryShape['findAppConfigValue'] = (
    key
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .select({ value: appConfig.value })
                .from(appConfig)
                .where(eq(appConfig.key, key))
                .limit(1)
            return row?.value ?? null
        })
    })

const findInvoiceArtifactByInvoiceId: SelfServeRepositoryShape['findInvoiceArtifactByInvoiceId'] =
    (invoiceId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select()
                    .from(billingInvoiceArtifact)
                    .where(eq(billingInvoiceArtifact.invoiceId, invoiceId))
                    .limit(1)
                // Tenant scope: an artifact of another organization reads as
                // absent, exactly like a foreign invoice id.
                if (
                    row !== undefined &&
                    row.organizationId !== currentOrganizationId()
                ) {
                    return null
                }
                return row ?? null
            })
        })

const upsertInvoiceArtifact: SelfServeRepositoryShape['upsertInvoiceArtifact'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .insert(billingInvoiceArtifact)
                    .values({
                        organizationId: input.organizationId,
                        billingAccountId: input.billingAccountId,
                        invoiceId: input.invoiceId,
                        number: input.number,
                        filename: input.filename,
                        mediaType: 'application/pdf',
                        byteLength: input.byteLength,
                        sha256: input.sha256,
                        content: input.content,
                        sellerTaxId: input.sellerTaxId,
                        buyerTaxId: input.buyerTaxId,
                    })
                    .onConflictDoUpdate({
                        target: [billingInvoiceArtifact.invoiceId],
                        set: {
                            number: input.number,
                            filename: input.filename,
                            mediaType: 'application/pdf',
                            byteLength: input.byteLength,
                            sha256: input.sha256,
                            content: input.content,
                            sellerTaxId: input.sellerTaxId,
                            buyerTaxId: input.buyerTaxId,
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error('upsert invoice artifact returned no row')
                }
                return row
            })
        })

export class BillingSelfServeRepository extends Context.Service<
    BillingSelfServeRepository,
    SelfServeRepositoryShape
>()('bff/BillingSelfServeRepository') {
    static readonly live = class BillingSelfServeRepositoryImpl implements SelfServeRepositoryShape {
        findPlanLimits = findPlanLimits
        listPlanChanges = listPlanChanges
        insertPlanChange = insertPlanChange
        findAppConfigValue = findAppConfigValue
        findInvoiceArtifactByInvoiceId = findInvoiceArtifactByInvoiceId
        upsertInvoiceArtifact = upsertInvoiceArtifact
    }
}
