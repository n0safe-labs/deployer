import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The ATTENTION (operations inbox) contract.
 *
 * ── WHY THIS IS THE BFF'S AND NOT A SERVICE'S ───────────────────────────────
 * The queue is not a table. Each row is DERIVED from a different service —
 * approvals (identity), admission requests (fleet), a service's latest failed
 * deployment (runtime + project), the public edge and the mesh (fleet). A service
 * owning "attention" would have to read four other services, which is exactly the
 * cross-service join the BFF exists to own.
 *
 * ── TWO IDENTITIES PER ROW, ON PURPOSE ──────────────────────────────────────
 * `id` names the CONDITION ("this service's latest deployment failed"). It is
 * stable while the condition lasts, so a UI can keep a row's identity across a
 * refetch. `fingerprint` names the EVIDENCE that proves it (`service:<id>:failed:
 * <deploymentId>`), so snooze/dismiss can reopen the row when the evidence moves:
 * the per-user state is keyed by fingerprint and therefore stops applying the
 * moment a new failure carries a new deployment id.
 *
 * ── WHY `owner` IS A CAPABILITY AND NOT A PERSON ────────────────────────────
 * There is no assignment API, so an "assigned to Bob" field would be a fake
 * operation (46:75-77). `owner.capability` is the permission that can close the
 * row; the UI resolves "is it you" from the session.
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
 * action-needed. Two levels, because a third rendered no differently and the
 * band's wording ("N blocking") counts exactly this split.
 */
export const attentionSeveritySchema = z.enum(['blocking', 'action'])

export const attentionOwnerSchema = z.object({
    /** The permission that closes the row, e.g. `approval:approve`. */
    capability: z.string(),
})

export const attentionItemSchema = z.object({
    /** Stable identity of the condition. */
    id: z.string(),
    /** Changes when the evidence changes, so a resolved-then-recurred row reopens. */
    fingerprint: z.string(),
    kind: attentionKindSchema,
    severity: attentionSeveritySchema,
    title: z.string(),
    detail: z.string(),
    /** Where the operator acts on it. The inbox never duplicates the mutation. */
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

const attentionListOutputSchema = z.object({
    items: z.array(attentionItemSchema),
    /**
     * Per-source outcome, so a failed read degrades instead of emptying the
     * inbox in silence — the same rule every multi-source BFF payload follows.
     */
    sections: z.array(
        z.object({
            name: z.string(),
            ok: z.boolean(),
            reason: z.string().optional(),
        })
    ),
    generatedAt: z.string(),
})

const attentionListOps = standard.zod(
    attentionListOutputSchema,
    'attentionList'
)
const attentionSeenOps = standard.zod(
    z.object({ seenAt: z.string() }),
    'attentionSeen'
)
const attentionSnoozeOps = standard.zod(
    z.object({ ok: z.boolean() }),
    'attentionSnooze'
)
const attentionDismissOps = standard.zod(
    z.object({ ok: z.boolean() }),
    'attentionDismiss'
)

/**
 * The queue, newest evidence first within severity.
 *
 * `state` is the only filter: the inbox's type/owner filters are a client view of
 * the same list, and the bell reads this procedure with the default (open) state
 * so there is one count, not a second aggregate.
 */
export const bffAttentionListContract = attentionListOps
    .list()
    .path('/attention')
    .input((b) =>
        b.query(
            z.object({
                state: z.enum(['open', 'snoozed', 'dismissed']).default('open'),
            })
        )
    )
    .output(attentionListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * "Mark all seen": ONE write per user, storing a watermark — not a per-row flag.
 *
 * A derived alert has no meaningful "read" (46:146-148); the watermark is what
 * makes "new since you left" answerable without inventing a read receipt per row.
 */
export const bffAttentionSeenContract = attentionSeenOps
    .create()
    .path('/attention/seen')
    .input((b) => b.body(z.object({})))
    .output((b) => b.body(z.object({ seenAt: z.string() })))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const snoozeInputSchema = z.object({
    fingerprint: z.string().min(1),
    until: z.iso.datetime(),
})

/**
 * Quiet one row until `until`. Per user and per fingerprint, so someone else's
 * snooze never hides a row from you.
 *
 * A blocking row cannot be snoozed: 32:151-153 says "never hides `blocking`
 * without 'until fixed'", and this contract has no "until fixed" — so the server
 * refuses with 409 rather than quietly hiding an outage.
 */
export const bffAttentionSnoozeContract = attentionSnoozeOps
    .create()
    .path('/attention/snooze')
    .input((b) => b.body(snoozeInputSchema))
    .output((b) => b.body(z.object({ ok: z.boolean() })))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Dismiss one row until its evidence changes. Same per-user, per-fingerprint rule
 * as snooze; blocking rows are refused (46:203, acceptance 5).
 */
export const bffAttentionDismissContract = attentionDismissOps
    .create()
    .path('/attention/dismiss')
    .input((b) => b.body(z.object({ fingerprint: z.string().min(1) })))
    .output((b) => b.body(z.object({ ok: z.boolean() })))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAttentionContract = oc
    .meta(openapi({ tags: ['Attention'], prefix: '/bff' }))
    .router({
        list: bffAttentionListContract,
        seen: bffAttentionSeenContract,
        snooze: bffAttentionSnoozeContract,
        dismiss: bffAttentionDismissContract,
    })

export type BffAttentionContract = typeof bffAttentionContract
