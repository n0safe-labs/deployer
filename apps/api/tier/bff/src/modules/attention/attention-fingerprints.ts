/**
 * Building a fingerprint: the evidence generation goes INSIDE the key.
 *
 * ── WHY THIS IS ONE FUNCTION AND NOT `String` TEMPLATES AT EACH CALL SITE ───
 * A fingerprint is what per-user snooze and dismiss are stored against. If two
 * writers spell the same condition differently, the shared row is duplicated and
 * a dismissal silently stops applying. Every builder names its family and its
 * generation in the same shape, and the specs pin the exact strings so a rename
 * is a deliberate change.
 *
 * The existing six families keep the fingerprints the derivation has always
 * produced (`approval:<id>:<n>/<m>`, `deployment:<serviceId>:failed:<runId>`,
 * …). That is not cosmetic: the shared row a sync writes and the row a consumer
 * writes must be the same key for the same fact, or the inbox would show it twice.
 */

/** `sourceType:sourceId:generation` for a family without a legacy spelling. */
export function attentionFingerprint(
    sourceType: string,
    sourceId: string,
    generation: string
): string {
    return `${sourceType}:${sourceId}:${generation}`
}

/** Matches `deriveAttentionItems`' approval row. */
export function approvalFingerprint(
    approvalId: string,
    approvals: number,
    required: number
): string {
    return `approval:${approvalId}:${String(approvals)}/${String(required)}`
}

/** Matches `deriveAttentionItems`' admission row. */
export function admissionFingerprint(admissionId: string): string {
    return `admission:${admissionId}:pending`
}

/** The run is the generation: a later failure is a new row. */
export function deploymentFailureFingerprint(
    serviceId: string,
    deploymentId: string
): string {
    return `deployment:${serviceId}:failed:${deploymentId}`
}

/** The heartbeat is the generation: a node that returns and goes silent again reopens. */
export function nodeSilenceFingerprint(
    nodeId: string,
    lastSeenAt: string
): string {
    return `node:${nodeId}:silent:${lastSeenAt}`
}

/** The opening instant is the generation: one row per outage, not one per channel. */
export function incidentFingerprint(incidentId: string): string {
    return `incident:${incidentId}`
}

/**
 * The decision count is the generation: every decision a reviewer records moves
 * the fingerprint, so a dismissed campaign returns when the remaining work
 * changes — but not on a plain refetch.
 */
export function accessReviewFingerprint(
    campaignId: string,
    pendingDecisions: number
): string {
    return `access_review:${campaignId}:${String(pendingDecisions)}`
}

/**
 * The latest failed attempt is the generation. A redelivery of the same failure
 * keeps the key (idempotent); a new failure after a quiet period is new evidence
 * and reopens the row.
 */
export function deliveryFailureFingerprint(
    channelId: string,
    resourceKey: string | null,
    lastFailedAt: string
): string {
    return `delivery_failure:${channelId}:${resourceKey ?? 'unknown'}:${lastFailedAt}`
}

/**
 * A service-down event's generation is its occurrence instant.
 *
 * `occurredAt` rather than `eventId` so a redelivered envelope is literally the
 * same key; two distinct outages have two instants and therefore two rows.
 */
export function serviceDownFingerprint(
    serviceId: string,
    occurredAt: string
): string {
    return attentionFingerprint('service', serviceId, `down:${occurredAt}`)
}
