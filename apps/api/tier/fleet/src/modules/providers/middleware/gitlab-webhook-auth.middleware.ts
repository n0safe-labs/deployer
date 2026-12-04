/**
 * GitLab Webhook Auth — the route guard for the GitLab webhook endpoint.
 *
 * GitLab POSTs deliveries to `/webhooks/gitlab` with:
 *   - `x-gitlab-event`      — the event name ("Push Hook", "Merge Request Hook", …)
 *   - `x-gitlab-token`      — the secret token configured on the webhook
 *   - `x-gitlab-event-uuid` — a unique delivery id (GitLab >= 17.4; idempotency key)
 *   - `idempotency-key`     — GitLab's explicit retry key, when it sends one
 *
 * ── WHY A TOKEN, NOT AN HMAC ──────────────────────────────────────────────
 * GitLab's "secret token" is a shared value sent verbatim in `X-Gitlab-Token`.
 * It is compared in constant time (both sides are SHA-256 hashed first, so
 * the comparison is fixed-length and does not leak the secret's length).
 * There is no signature over the body; the raw bytes therefore do not need to
 * be captured for verification.
 *
 * ── IDEMPOTENCY ───────────────────────────────────────────────────────────
 * The database is the authority: a unique index on
 * `gitlab_webhook_events.delivery_id` makes the first INSERT the atomic claim.
 * Older GitLab versions send no UUID, so a stable fingerprint of the event
 * (event type + project + branch/MR + commit/action) is used instead. A retry
 * is a duplicate either way and never reaches the dispatcher twice.
 *
 * Fails `FleetUnauthorized` (401) when no account has a secret, the header is
 * missing, or it matches no active account. This is the same fail-closed rule
 * the GitHub guard applies.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

import { Effect } from 'effect'

import type { GitlabWebhookInput } from '@deployer/fleet-contracts'

import { FleetUnauthorized } from '@/core/fleet.errors'

import {
    GitlabAppsStore,
    isUnderAccount,
} from '../code/gitlab/repositories/gitlab-apps.repository'

export type GitlabWebhookContext = {
    /** Normalized event name: `push`, `merge_request`, or the lowercased GitLab name. */
    eventType: string
    /** The event UUID, Idempotency-Key, or a stable fingerprint for older GitLab. */
    deliveryId: string
    /** The account whose token verified this delivery, when one matched by URL. */
    gitlabAppId: string | null
    /** The project's web URL, used to find the linked services. */
    projectUrl: string | null
    /** Set when the delivery was skipped (duplicate) before reaching the handler. */
    skippedReason?: string
}

/** A local record guard: fleet does not depend on the type-guards package. */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A narrowing helper for this file; Bun's checker does not narrow `unknown` across the local guard. */
function asRecord(value: unknown): Record<string, unknown> | null {
    return isRecord(value) ? value : null
}

/** Fixed-length, constant-time comparison: hash both sides, then compare the digests. */
function constantTimeEqual(left: string, right: string): boolean {
    const a = createHash('sha256').update(left, 'utf8').digest()
    const b = createHash('sha256').update(right, 'utf8').digest()
    return timingSafeEqual(a, b)
}

/**
 * GitLab's header names the event with a human label ("Push Hook"). Normalize
 * it to the provider/event vocabulary the rest of the system already uses.
 */
export function normalizeGitlabEventName(raw: string): string {
    const normalized = raw.trim().toLowerCase()
    if (normalized === 'push hook' || normalized === 'push') return 'push'
    if (
        normalized === 'merge request hook' ||
        normalized === 'merge request' ||
        normalized === 'merge_request'
    ) {
        return 'merge_request'
    }
    return normalized.replace(/\s+hook$/, '').replace(/\s+/g, '_')
}

/** The event the body itself names, used when the header is absent. */
function eventTypeFromBody(body: unknown): string | null {
    const record = asRecord(body)
    if (!record) return null
    const kind = record.object_kind ?? record.event_type
    return typeof kind === 'string' && kind.trim() !== ''
        ? normalizeGitlabEventName(kind)
        : null
}

/** The project's canonical web URL, whichever field this GitLab version sent. */
export function projectUrlFromPayload(
    body: unknown,
    baseUrl?: string
): string | null {
    const record = asRecord(body)
    if (!record) return null
    const project = asRecord(record.project)
    const repository = asRecord(record.repository)
    const candidates = [
        project?.web_url,
        project?.homepage,
        repository?.homepage,
    ]
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim() !== '') {
            return candidate.trim()
        }
    }
    // A relayed or minimized fixture may keep only the path. The account's own
    // URL is the instance root, so the project URL is root + namespace path.
    const path = project?.path_with_namespace
    if (
        baseUrl !== undefined &&
        typeof path === 'string' &&
        path.trim() !== ''
    ) {
        return `${baseUrl.replace(/\/+$/, '')}/${path.trim().replace(/^\/+/, '')}`
    }
    return null
}

/**
 * A stable delivery fingerprint for GitLab versions without an event UUID.
 * It names the facts that make two deliveries the SAME event: the project, the
 * branch or MR, and the commit/action the event carries. Re-sending an identical
 * event is exactly what idempotency must collapse; a new commit or action
 * produces a different fingerprint and is processed.
 */
export function derivedGitlabDeliveryId(
    eventType: string,
    body: unknown
): string {
    let identity = ''
    const record = asRecord(body)
    if (record) {
        const project = asRecord(record.project)
        const attributes = asRecord(record.object_attributes)
        const lastCommit = asRecord(attributes?.last_commit)
        identity = [
            project?.id,
            record.ref,
            record.after,
            record.checkout_sha,
            attributes?.iid,
            attributes?.action,
            attributes?.state,
            lastCommit?.id,
        ]
            .filter((value) => value !== undefined && value !== null)
            .map((value) => {
                if (typeof value === 'string') return value
                if (typeof value === 'number' || typeof value === 'boolean')
                    return String(value)
                return JSON.stringify(value)
            })
            .join('|')
    }
    if (identity === '') {
        identity =
            typeof body === 'string' ? body : JSON.stringify(body ?? null)
    }
    const hash = createHash('sha256')
        .update(`${eventType}:${identity}`)
        .digest('hex')
    return `derived:${hash}`
}

/** Read the delivery id GitLab supplied, falling back to the stable fingerprint. */
function deliveryIdOf(input: GitlabWebhookInput, eventType: string): string {
    const headers = input.headers
    const explicit =
        headers?.['x-gitlab-event-uuid'] ?? headers?.['idempotency-key']
    return explicit !== undefined && explicit.trim() !== ''
        ? explicit.trim()
        : derivedGitlabDeliveryId(eventType, input.body)
}

/**
 * Guard one GitLab webhook delivery:
 *  - verify `X-Gitlab-Token` against every active account's stored secret
 *    (constant time, fail closed when none is configured),
 *  - pick the account whose URL contains the project (so a self-hosted
 *    account and gitlab.com can coexist),
 *  - claim the delivery durably before the handler dispatches it.
 */
export const guardGitlabWebhook = Effect.fn('gitlabWebhookAuth')(function* (
    input: GitlabWebhookInput
) {
    const store = yield* GitlabAppsStore
    const headers = input.headers ?? {}
    const rawEvent = headers['x-gitlab-event'] ?? ''
    const eventType =
        rawEvent.trim() === ''
            ? (eventTypeFromBody(input.body) ?? 'unknown')
            : normalizeGitlabEventName(rawEvent)
    const token =
        headers['x-gitlab-token'] ?? headers['x-gitlab-secret-token'] ?? ''
    const deliveryId = deliveryIdOf(input, eventType)

    const accounts = yield* store.findActiveWebhookAccounts()
    if (accounts.length === 0) {
        yield* Effect.logWarning(
            `GitLab webhook delivery ${deliveryId} rejected: no account has a webhook secret configured (fail closed)`
        )
        return yield* new FleetUnauthorized({
            reason: 'Webhook secret is not configured',
        })
    }
    if (token.trim() === '') {
        yield* Effect.logWarning(
            `GitLab webhook delivery ${deliveryId} rejected: missing X-Gitlab-Token`
        )
        return yield* new FleetUnauthorized({
            reason: 'Missing X-Gitlab-Token header',
        })
    }

    // Compare against EVERY account (no early exit) so a valid token for one
    // account is not distinguishable by timing from an invalid one.
    const matching = accounts.filter((account) =>
        constantTimeEqual(token, account.webhookSecret)
    )
    if (matching.length === 0) {
        yield* Effect.logWarning(
            `GitLab webhook delivery ${deliveryId} rejected: token does not match any active account`
        )
        return yield* new FleetUnauthorized({
            reason: 'Invalid webhook token',
        })
    }

    const projectUrl =
        projectUrlFromPayload(input.body) ??
        projectUrlFromPayload(input.body, matching[0]?.url)
    const byUrl =
        projectUrl === null
            ? []
            : [...matching]
                  .filter((account) => isUnderAccount(projectUrl, account.url))
                  .sort((a, b) => b.url.length - a.url.length)
    if (projectUrl !== null && byUrl.length === 0) {
        // A token is per webhook, not a licence to speak for every project the
        // platform knows. If the payload names a project outside every account
        // whose secret matched, fail closed rather than dispatch it.
        yield* Effect.logWarning(
            `GitLab webhook delivery ${deliveryId} rejected: token matched an account but project ${projectUrl} is not under it`
        )
        return yield* new FleetUnauthorized({
            reason: 'Invalid webhook token for project',
        })
    }
    const account = byUrl[0] ?? matching[0] ?? null

    const claimed = yield* store.claimWebhookDelivery({
        appId: account?.id ?? null,
        event: eventType,
        deliveryId,
        payload: input.body,
    })
    if (!claimed) {
        yield* Effect.logWarning(
            `Duplicate GitLab webhook delivery ignored: ${deliveryId}`
        )
        return {
            eventType,
            deliveryId,
            gitlabAppId: account?.id ?? null,
            projectUrl,
            skippedReason: 'duplicate_delivery',
        } satisfies GitlabWebhookContext
    }

    return {
        eventType,
        deliveryId,
        gitlabAppId: account?.id ?? null,
        projectUrl,
    } satisfies GitlabWebhookContext
})
