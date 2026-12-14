import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The inbox's row, as bff derives it. Not a procedure of its own: the Board
 * projects it into "needs you", and the Inbox screen will return it whole.
 *
 * ── TWO IDENTITIES PER ROW, ON PURPOSE ──────────────────────────────────────
 * `id` names the CONDITION ("this service's latest deployment failed"): stable
 * while the condition lasts, so a client can keep a row's identity across a
 * refetch. `fingerprint` names the EVIDENCE that proves it, so snooze and dismiss
 * can reopen the row when the evidence moves.
 *
 * ── WHY `owner` IS A CAPABILITY AND NOT A PERSON ────────────────────────────
 * There is no assignment API, so an "assigned to Bob" field would be a fake
 * operation. `owner.capability` is the permission that can close the row.
 */
export const attentionKindSchema = z.enum([
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
])

/**
 * Blocking = the platform is down or a decision expires. Everything else is
 * action-needed. Two levels, because a third rendered no differently.
 */
export const attentionSeveritySchema = z.enum(['blocking', 'action'])

export const attentionOwnerSchema = z.object({
    /** The permission that closes the row, e.g. `approval:approve`. */
    capability: z.string(),
})

export const attentionItemSchema = z.object({
    id: z.string(),
    fingerprint: z.string(),
    kind: attentionKindSchema,
    severity: attentionSeveritySchema,
    title: z.string(),
    detail: z.string(),
    /** Where the operator acts on it, as the SOURCE names it (an old-app path today). */
    href: z.string(),
    owner: attentionOwnerSchema,
    /** When the source first reported this condition (ISO 8601). */
    createdAt: z.string(),
    /** The user's seen watermark when this row predates it; null = new to them. */
    seenAt: z.string().nullable(),
    /** Set while a snooze is active, so the row can reappear at that time. */
    snoozedUntil: z.string().nullable(),
})

export type AttentionItem = z.output<typeof attentionItemSchema>

// ── Maintenance windows under attention ─────────────────────────────────────
//
// A thin, typed write path for the inbox/service surfaces, NOT a replacement
// for the settings editor: `create` only ever writes a one-off window, and the
// full editor (recurring schedules, deployment actions) stays under alerts.
// The read answers "what is silencing pages right now, and what may a window
// never silence" from the same pure rules the dispatcher evaluates.

/** Scopes this surface may create; the full editor also knows `node`. */
export const attentionMaintenanceScopeSchema = z.enum([
    'platform',
    'project',
    'service',
])
export type AttentionMaintenanceScope = z.output<
    typeof attentionMaintenanceScopeSchema
>

/** Every scope an ACTIVE stored window may carry, including `node`. */
export const attentionMaintenanceWindowScopeSchema = z.enum([
    'platform',
    'project',
    'service',
    'node',
])

export const attentionMaintenanceWindowSchema = z.object({
    id: z.string(),
    name: z.string(),
    scope: attentionMaintenanceWindowScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    startsAt: z.string().nullable(),
    endsAt: z.string().nullable(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    /** The instant the window closes, when it is active and bounded. */
    until: z.string().nullable(),
    suppressNotifications: z.boolean(),
    /** Ledger rows for this window in the last 7 days (suppressed decisions). */
    suppressedCount: z.number().int().nonnegative(),
})
export type AttentionMaintenanceWindow = z.output<
    typeof attentionMaintenanceWindowSchema
>

export const attentionMaintenanceOverviewQuerySchema = z.object({
    serviceId: z.string().min(1).optional(),
    projectId: z.string().min(1).optional(),
})
export type AttentionMaintenanceOverviewQuery = z.output<
    typeof attentionMaintenanceOverviewQuerySchema
>

export const attentionMaintenanceOverviewSchema = z.object({
    windows: z.array(attentionMaintenanceWindowSchema),
    suppressionPolicy: z.object({
        /** Fault-shaped and recovery event types a window may silence. */
        suppressible: z.array(z.string()),
        /** Hard event types a window may never silence. */
        never: z.array(z.string()),
    }),
    suppressed: z.object({
        /** Suppressed decisions in the last 7 days. */
        count: z.number().int().nonnegative(),
        lastAt: z.string().nullable(),
    }),
    generatedAt: z.string(),
})
export type AttentionMaintenanceOverview = z.output<
    typeof attentionMaintenanceOverviewSchema
>

export const attentionMaintenanceCreateSchema = z.object({
    name: z.string().trim().min(1).max(120),
    scope: attentionMaintenanceScopeSchema,
    projectId: z.string().trim().min(1).nullable().default(null),
    serviceId: z.string().trim().min(1).nullable().default(null),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    reason: z.string().trim().min(3).max(500),
})
export type AttentionMaintenanceCreate = z.output<
    typeof attentionMaintenanceCreateSchema
>

const maintenanceOverviewOps = standard.zod(
    attentionMaintenanceOverviewSchema,
    'attentionMaintenanceOverview'
)
const maintenanceCreateOps = standard.zod(
    attentionMaintenanceWindowSchema,
    'attentionMaintenanceCreate'
)

export const attentionMaintenanceOverviewContract = maintenanceOverviewOps
    .list()
    .path('/maintenance/windows')
    .input((b) => b.query(attentionMaintenanceOverviewQuerySchema))
    .output(attentionMaintenanceOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const attentionMaintenanceCreateContract = maintenanceCreateOps
    .create()
    .path('/maintenance/windows')
    .input((b) => b.body(attentionMaintenanceCreateSchema))
    .output(attentionMaintenanceWindowSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const maintenanceContract = oc.router({
    overview: attentionMaintenanceOverviewContract,
    create: attentionMaintenanceCreateContract,
})

export type MaintenanceContract = typeof maintenanceContract
