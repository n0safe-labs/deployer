/**
 * Gitea Webhook Auth — the route guard for the Gitea webhook endpoint.
 *
 * Gitea POSTs deliveries to `/webhooks/gitea` with:
 *   - `x-gitea-event`      — the event name ("push", "pull_request", …)
 *   - `x-gitea-delivery`   — a unique delivery UUID (idempotency key)
 *   - `x-gitea-signature`  — bare lowercase hex HMAC-SHA256 of the RAW body
 *   - `x-hub-signature-256`— the same digest as `sha256=<hex>` (GitHub-compatible)
 *
 * ── WHY THE RAW BODY ──────────────────────────────────────────────────────
 * The signature covers the exact bytes Gitea sent. Re-serializing the parsed
 * body changes whitespace/key order, so this guard takes `request.rawBody` and
 * fails closed when the parser did not capture it.
 *
 * ── IDEMPOTENCY ───────────────────────────────────────────────────────────
 * `gitea_webhook_events.delivery_id` is unique and the first INSERT is the
 * atomic claim. `X-Gitea-Delivery` is the key when present; older/proxied
 * deliveries fall back to a stable SHA-256 fingerprint of the event facts.
 *
 * Fails `FleetUnauthorized` (401) when no account has a secret, the raw body or
 * signature is missing, the signature matches no active account, or the
 * payload names a project outside every matching account. This is the same
 * fail-closed rule the GitHub and GitLab guards apply.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { Effect } from 'effect'

import type { GiteaWebhookInput } from '@deployer/fleet-contracts'

import { FleetUnauthorized } from '@/core/fleet.errors'

import {
    GiteaAppsStore,
    isUnderGiteaAccount,
} from '../code/gitea/repositories/gitea-apps.repository'

export type GiteaWebhookContext = {
    /** Normalized event name: `push`, `pull_request`, or the lowercased Gitea name. */
    eventType: string
    /** `X-Gitea-Delivery`, or a stable fingerprint when Gitea did not send one. */
    deliveryId: string
    /** The account whose secret verified this delivery. */
    giteaAppId: string | null
    /** The repository's web URL, used to find the linked services. */
    projectUrl: string | null
    /** Set when the delivery was skipped (duplicate) before reaching the handler. */
    skippedReason?: string
}

/** A local record guard: fleet does not depend on the type-guards package here. */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return isRecord(value) ? value : null
}

/** Fixed-length, constant-time comparison: hash both sides, then compare the digests. */
function constantTimeEqual(left: string, right: string): boolean {
    const a = createHash('sha256').update(left, 'utf8').digest()
    const b = createHash('sha256').update(right, 'utf8').digest()
    return timingSafeEqual(a, b)
}

/** Gitea's header is already lowercase (`push`, `pull_request`); tolerate human variants. */
export function normalizeGiteaEventName(raw: string): string {
    const normalized = raw.trim().toLowerCase()
    if (normalized === 'pull request' || normalized === 'pull-request') {
        return 'pull_request'
    }
    return normalized.replace(/\s+/g, '_')
}

/** The event the body itself names, used when the header is absent. */
function eventTypeFromBody(body: unknown): string | null {
    const record = asRecord(body)
    if (!record) return null
    const explicit = record.event_type ?? record.event
    if (typeof explicit === 'string' && explicit.trim() !== '') {
        return normalizeGiteaEventName(explicit)
    }
    if (isRecord(record.pull_request) && typeof record.action === 'string') {
        return 'pull_request'
    }
    if (typeof record.ref === 'string') return 'push'
    return null
}

/** The repository's canonical web URL, whichever field this Gitea version sent. */
export function repositoryUrlFromPayload(
    body: unknown,
    baseUrl?: string
): string | null {
    const record = asRecord(body)
    if (!record) return null
    const repository = asRecord(record.repository)
    if (!repository) return null

    const web = repository.html_url
    if (typeof web === 'string' && web.trim() !== '') return web.trim()

    const clone = repository.clone_url
    if (typeof clone === 'string' && clone.trim() !== '') {
        return clone.trim().replace(/\.git$/, '')
    }

    // A minimized fixture may keep only the namespace path. The account's own
    // URL is the instance root, so the project URL is root + full_name.
    const fullName = repository.full_name
    if (
        baseUrl !== undefined &&
        typeof fullName === 'string' &&
        fullName.trim() !== ''
    ) {
        return `${baseUrl.replace(/\/+$/, '')}/${fullName.trim().replace(/^\/+/, '')}`
    }
    return null
}

/**
 * A stable delivery fingerprint for deliveries without `X-Gitea-Delivery`.
 * It names the facts that make two deliveries the SAME event: repository,
 * branch/PR, commit and action. A new commit or action produces a new one.
 */
export function derivedGiteaDeliveryId(
    eventType: string,
    body: unknown
): string {
    let identity = ''
    const record = asRecord(body)
    if (record) {
        const repository = asRecord(record.repository)
        const pullRequest = asRecord(record.pull_request)
        const head = asRecord(pullRequest?.head)
        identity = [
            repository?.id,
            repository?.full_name,
            record.ref,
            record.after,
            record.before,
            record.action,
            pullRequest?.number,
            pullRequest?.state,
            head?.sha,
            record.commit_id,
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

/** Read the delivery id Gitea supplied, falling back to the stable fingerprint. */
function deliveryIdOf(input: GiteaWebhookInput, eventType: string): string {
    const headers = input.headers ?? {}
    const explicit =
        headers['x-gitea-delivery'] ??
        headers['x-forgejo-delivery'] ??
        undefined
    return explicit !== undefined && explicit.trim() !== ''
        ? explicit.trim()
        : derivedGiteaDeliveryId(eventType, input.body)
}

/** The bare hex signature, accepting Gitea's GitHub-compatible header as a fallback. */
function signatureOf(input: GiteaWebhookInput): string {
    const headers = input.headers ?? {}
    const bare =
        headers['x-gitea-signature'] ?? headers['x-forgejo-signature'] ?? ''
    if (bare.trim() !== '') return bare.trim().toLowerCase()
    const github = headers['x-hub-signature-256'] ?? ''
    const normalized = github.trim().toLowerCase()
    return normalized.startsWith('sha256=')
        ? normalized.slice('sha256='.length)
        : normalized
}

/** True when `signatureHex` is the HMAC-SHA256 of `rawBody` under `secret`. */
function signatureMatches(
    secret: string,
    rawBody: Buffer | string,
    signatureHex: string
): boolean {
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex')
    return constantTimeEqual(expected, signatureHex)
}

/**
 * Guard one Gitea webhook delivery:
 *  - verify `X-Gitea-Signature` against every active account's stored secret
 *    (constant time, fail closed when none is configured),
 *  - pick the account whose URL contains the repository (so several
 *    self-hosted instances can coexist),
 *  - claim the delivery durably before the handler dispatches it.
 */
export const guardGiteaWebhook = Effect.fn('giteaWebhookAuth')(function* (
    input: GiteaWebhookInput,
    rawBody: Buffer | string | undefined
) {
    const store = yield* GiteaAppsStore
    const headers = input.headers ?? {}
    const rawEvent =
        headers['x-gitea-event'] ?? headers['x-forgejo-event'] ?? ''
    const eventType =
        rawEvent.trim() === ''
            ? (eventTypeFromBody(input.body) ?? 'unknown')
            : normalizeGiteaEventName(rawEvent)
    const deliveryId = deliveryIdOf(input, eventType)
    const signature = signatureOf(input)

    const accounts = yield* store.findActiveWebhookAccounts()
    if (accounts.length === 0) {
        yield* Effect.logWarning(
            `Gitea webhook delivery ${deliveryId} rejected: no account has a webhook secret configured (fail closed)`
        )
        return yield* new FleetUnauthorized({
            reason: 'Webhook secret is not configured',
        })
    }
    if (rawBody === undefined) {
        yield* Effect.logWarning(
            `Gitea webhook delivery ${deliveryId} rejected: the raw body is unavailable`
        )
        return yield* new FleetUnauthorized({
            reason: 'Raw webhook body is unavailable',
        })
    }
    if (signature === '') {
        yield* Effect.logWarning(
            `Gitea webhook delivery ${deliveryId} rejected: missing X-Gitea-Signature`
        )
        return yield* new FleetUnauthorized({
            reason: 'Missing X-Gitea-Signature header',
        })
    }

    // Compare against EVERY account (no early exit) so a valid secret for one
    // account is not distinguishable by timing from an invalid one.
    const matching = accounts.filter((account) =>
        signatureMatches(account.webhookSecret, rawBody, signature)
    )
    if (matching.length === 0) {
        yield* Effect.logWarning(
            `Gitea webhook delivery ${deliveryId} rejected: signature does not match any active account`
        )
        return yield* new FleetUnauthorized({
            reason: 'Invalid webhook signature',
        })
    }

    const projectUrl =
        repositoryUrlFromPayload(input.body) ??
        repositoryUrlFromPayload(input.body, matching[0]?.url)
    const byUrl =
        projectUrl === null
            ? []
            : [...matching]
                  .filter((account) =>
                      isUnderGiteaAccount(projectUrl, account.url)
                  )
                  .sort((a, b) => b.url.length - a.url.length)
    if (projectUrl !== null && byUrl.length === 0) {
        // A secret is per webhook, not a licence to speak for every project the
        // platform knows. If the payload names a project outside every account
        // whose secret matched, fail closed rather than dispatch it.
        yield* Effect.logWarning(
            `Gitea webhook delivery ${deliveryId} rejected: signature matched an account but project ${projectUrl} is not under it`
        )
        return yield* new FleetUnauthorized({
            reason: 'Invalid webhook signature for project',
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
            `Duplicate Gitea webhook delivery ignored: ${deliveryId}`
        )
        return {
            eventType,
            deliveryId,
            giteaAppId: account?.id ?? null,
            projectUrl,
            skippedReason: 'duplicate_delivery',
        } satisfies GiteaWebhookContext
    }

    return {
        eventType,
        deliveryId,
        giteaAppId: account?.id ?? null,
        projectUrl,
    } satisfies GiteaWebhookContext
})
