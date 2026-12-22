import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Status-page subscriber administration (H10 F3).
 *
 * A dedicated additive router under `/status-page/admin/subscribers/*`. The
 * public subscribe/confirm/unsubscribe procedures stay on `statusPageContract`;
 * these procedures are authenticated and scoped to a root group the caller can
 * read in their own project tree.
 *
 * ── REDACTION ───────────────────────────────────────────────────────────────
 * Every answer carries a masked address and the SHA-256 address hash — never
 * the raw email/webhook URL, never a confirm/unsubscribe token or token hash.
 * `resend` sends the bearer token through the SMTP transport and never returns
 * it either.
 *
 * ── LIFECYCLE ───────────────────────────────────────────────────────────────
 * `verify` marks a subscriber confirmed; `remove` marks it unsubscribed while
 * preserving delivery evidence; `suppress`/`unsuppress` record an address
 * block independent of status; `resend` delivers a fresh confirmation link and
 * only then rotates the token and sets the row pending. A failed delivery keeps
 * the old token/status, persists the failed attempt, and refuses with a typed
 * dependency error naming SMTP plus the manual path.
 */

export const STATUS_PAGE_ADMIN_DEFAULT_LIMIT = 25
export const STATUS_PAGE_ADMIN_MAX_LIMIT = 100
export const STATUS_PAGE_ADMIN_MAX_OFFSET = 1_000_000
export const STATUS_PAGE_ADMIN_QUERY_MAX = 200
export const STATUS_PAGE_ADMIN_REASON_MAX = 500

export const statusPageAdminSubscriberChannelSchema = z.enum([
    'email',
    'webhook',
])
export type StatusPageAdminSubscriberChannel = z.output<
    typeof statusPageAdminSubscriberChannelSchema
>

export const statusPageAdminSubscriberStatusSchema = z.enum([
    'pending',
    'confirmed',
    'unsubscribed',
])
export type StatusPageAdminSubscriberStatus = z.output<
    typeof statusPageAdminSubscriberStatusSchema
>

export const statusPageAdminEventActionSchema = z.enum([
    'verify',
    'remove',
    'resend_confirmation',
    'suppress',
    'unsuppress',
])
export type StatusPageAdminEventAction = z.output<
    typeof statusPageAdminEventActionSchema
>

export const statusPageAdminSuppressionSchema = z.object({
    suppressed: z.boolean(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime().nullable(),
})
export type StatusPageAdminSuppression = z.output<
    typeof statusPageAdminSuppressionSchema
>

export const statusPageAdminSubscriberSchema = z.object({
    id: z.uuid(),
    statusPageId: z.uuid(),
    channel: statusPageAdminSubscriberChannelSchema,
    /** Display-safe masked email or webhook origin; never the raw address. */
    maskedAddress: z.string(),
    /** SHA-256 hex of the normalized address; the suppression key. */
    addressHash: z.string().regex(/^[0-9a-f]{64}$/),
    status: statusPageAdminSubscriberStatusSchema,
    suppression: statusPageAdminSuppressionSchema,
    confirmExpiresAt: z.iso.datetime().nullable(),
    confirmedAt: z.iso.datetime().nullable(),
    unsubscribedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type StatusPageAdminSubscriber = z.output<
    typeof statusPageAdminSubscriberSchema
>

export const statusPageAdminDeliverySchema = z.object({
    id: z.uuid(),
    attempt: z.number().int().positive(),
    delivered: z.boolean(),
    responseStatus: z.number().int().nullable(),
    /** Bounded, redacted transport error; null on success. */
    error: z.string().nullable(),
    deliveredAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
})
export type StatusPageAdminDelivery = z.output<
    typeof statusPageAdminDeliverySchema
>

export const statusPageAdminSubscriberDetailSchema =
    statusPageAdminSubscriberSchema.extend({
        lastDelivery: statusPageAdminDeliverySchema.nullable(),
    })
export type StatusPageAdminSubscriberDetail = z.output<
    typeof statusPageAdminSubscriberDetailSchema
>

export const statusPageAdminSubscribersListQuerySchema = z.object({
    rootId: z.uuid(),
    status: statusPageAdminSubscriberStatusSchema.optional(),
    channel: statusPageAdminSubscriberChannelSchema.optional(),
    query: z.string().trim().max(STATUS_PAGE_ADMIN_QUERY_MAX).optional(),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(STATUS_PAGE_ADMIN_MAX_LIMIT)
        .default(STATUS_PAGE_ADMIN_DEFAULT_LIMIT),
    offset: z.coerce
        .number()
        .int()
        .min(0)
        .max(STATUS_PAGE_ADMIN_MAX_OFFSET)
        .default(0),
})
export type StatusPageAdminSubscribersListQuery = z.output<
    typeof statusPageAdminSubscribersListQuerySchema
>

export const statusPageAdminSubscribersListSchema = z.object({
    items: z.array(statusPageAdminSubscriberSchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
    hasMore: z.boolean(),
})
export type StatusPageAdminSubscribersList = z.output<
    typeof statusPageAdminSubscribersListSchema
>

export const statusPageAdminSubscriberTargetSchema = z.object({
    rootId: z.uuid(),
})
export type StatusPageAdminSubscriberTarget = z.output<
    typeof statusPageAdminSubscriberTargetSchema
>

export const statusPageAdminSubscriberSuppressInputSchema =
    statusPageAdminSubscriberTargetSchema.extend({
        reason: z.string().trim().max(STATUS_PAGE_ADMIN_REASON_MAX).optional(),
    })
export type StatusPageAdminSubscriberSuppressInput = z.output<
    typeof statusPageAdminSubscriberSuppressInputSchema
>

const subscriberOps = standard.zod(
    statusPageAdminSubscriberSchema,
    'statusPageAdminSubscriber'
)
const subscriberDetailOps = standard.zod(
    statusPageAdminSubscriberDetailSchema,
    'statusPageAdminSubscriberDetail'
)
const subscriberListOps = standard.zod(
    statusPageAdminSubscribersListSchema,
    'statusPageAdminSubscriberList'
)

const subscriberParams = z.object({ subscriberId: z.uuid() })

/** GET /status-page/admin/subscribers — bounded, filtered, redacted list. */
export const statusPageAdminSubscribersListContract = subscriberListOps
    .list()
    .path('/status-page/admin/subscribers')
    .input((b) => b.query(statusPageAdminSubscribersListQuerySchema))
    .output(statusPageAdminSubscribersListSchema)
    .summary('List status-page subscribers (masked, filtered, paginated)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /status-page/admin/subscribers/{subscriberId} — masked detail + last delivery. */
export const statusPageAdminSubscriberGetContract = subscriberDetailOps
    .read()
    .path('/status-page/admin/subscribers/{subscriberId}')
    .input((b) =>
        b.params(subscriberParams).query(z.object({ rootId: z.uuid() }))
    )
    .output(statusPageAdminSubscriberDetailSchema)
    .summary('Read one status-page subscriber (masked)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /status-page/admin/subscribers/{subscriberId}/verify */
export const statusPageAdminSubscriberVerifyContract = subscriberOps
    .create()
    .path('/status-page/admin/subscribers/{subscriberId}/verify')
    .input((b) =>
        b.params(subscriberParams).body(statusPageAdminSubscriberTargetSchema)
    )
    .output(statusPageAdminSubscriberSchema)
    .summary('Mark a status-page subscriber confirmed')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /status-page/admin/subscribers/{subscriberId}/remove */
export const statusPageAdminSubscriberRemoveContract = subscriberOps
    .create()
    .path('/status-page/admin/subscribers/{subscriberId}/remove')
    .input((b) =>
        b.params(subscriberParams).body(statusPageAdminSubscriberTargetSchema)
    )
    .output(statusPageAdminSubscriberSchema)
    .summary('Unsubscribe a status-page subscriber while keeping evidence')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /status-page/admin/subscribers/{subscriberId}/resend */
export const statusPageAdminSubscriberResendContract = subscriberOps
    .create()
    .path('/status-page/admin/subscribers/{subscriberId}/resend')
    .input((b) =>
        b.params(subscriberParams).body(statusPageAdminSubscriberTargetSchema)
    )
    .output(statusPageAdminSubscriberSchema)
    .summary('Resend a confirmation email and rotate its token after delivery')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /status-page/admin/subscribers/{subscriberId}/suppress */
export const statusPageAdminSubscriberSuppressContract = subscriberOps
    .create()
    .path('/status-page/admin/subscribers/{subscriberId}/suppress')
    .input((b) =>
        b
            .params(subscriberParams)
            .body(statusPageAdminSubscriberSuppressInputSchema)
    )
    .output(statusPageAdminSubscriberSchema)
    .summary('Suppress a subscriber address on this status page')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /status-page/admin/subscribers/{subscriberId}/unsuppress */
export const statusPageAdminSubscriberUnsuppressContract = subscriberOps
    .create()
    .path('/status-page/admin/subscribers/{subscriberId}/unsuppress')
    .input((b) =>
        b.params(subscriberParams).body(statusPageAdminSubscriberTargetSchema)
    )
    .output(statusPageAdminSubscriberSchema)
    .summary('Lift a subscriber address suppression')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusPageAdminContract = oc.router({
    subscribersList: statusPageAdminSubscribersListContract,
    subscriberGet: statusPageAdminSubscriberGetContract,
    subscriberVerify: statusPageAdminSubscriberVerifyContract,
    subscriberRemove: statusPageAdminSubscriberRemoveContract,
    subscriberResend: statusPageAdminSubscriberResendContract,
    subscriberSuppress: statusPageAdminSubscriberSuppressContract,
    subscriberUnsuppress: statusPageAdminSubscriberUnsuppressContract,
})
export type StatusPageAdminContract = typeof statusPageAdminContract
