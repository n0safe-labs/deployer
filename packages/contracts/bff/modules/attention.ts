import z from 'zod/v4'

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
