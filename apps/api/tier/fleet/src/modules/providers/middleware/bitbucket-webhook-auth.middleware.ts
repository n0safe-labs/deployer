/**
 * Bitbucket Cloud Webhook Auth — the route guard for the Bitbucket webhook endpoint.
 *
 * Bitbucket POSTs deliveries to `/webhooks/bitbucket` with:
 *   - `X-Event-Key`     — `repo:push`, `pullrequest:created`, …
 *   - `X-Hub-Signature` — `sha256=<hex>`, an HMAC-SHA256 of the RAW body
 *   - `X-Hook-UUID`     — the webhook's own UUID (stable across deliveries)
 *   - `X-Request-UUID`  — a per-request UUID (may change on a retry)
 *
 * ── RAW BYTES, CONSTANT TIME, FAIL CLOSED ─────────────────────────────────
 * The signature covers the exact bytes Bitbucket sent. The guard requires the
 * raw body captured before JSON decoding and never re-serializes `input.body`.
 * Every active account's secret is tried (no early exit) so a valid secret for
 * one account cannot be distinguished by timing from an invalid one. When no
 * account has a secret, the delivery is refused: an unsigned webhook is never
 * accepted merely because an operator has not configured one yet.
 *
 * ── PROJECT/WORKSPACE ACCOUNT SELECTION ───────────────────────────────────
 * A secret proves the DELIVERY is ours; it does not prove the payload may speak
 * for every workspace we know. The repository's workspace must be the account's
 * workspace, otherwise the delivery is refused. Several workspace accounts can
 * coexist, and the workspace is the whole account identity on bitbucket.org.
 *
 * ── IDEMPOTENCY ───────────────────────────────────────────────────────────
 * Bitbucket has no GitHub-style delivery id that survives a retry. A stable
 * fingerprint of the event (event key + repository identity + branch/commit or
 * pull request id/commit/updated_on) is the idempotency key. The unique index
 * on `bitbucket_webhook_events.delivery_id` makes the first INSERT the durable
 * claim; a retry conflicts and never reaches the dispatcher twice.
 */
import { createHmac, createHash, timingSafeEqual } from 'node:crypto'

import { Effect } from 'effect'

import {
    normalizeBitbucketEventKey,
    type BitbucketWebhookInput,
} from '@deployer/fleet-contracts/modules/providers/code/bitbucket/contracts'

import { FleetUnauthorized } from '@/core/fleet.errors'

import {
    BitbucketAppsStore,
    normalizeBitbucketWorkspace,
} from '../code/bitbucket/repositories/bitbucket-apps.repository'

export type BitbucketWebhookContext = {
    /** Normalized event name: `push`, `pullrequest`, or the lowercased raw key. */
    eventType: string
    /** The raw `X-Event-Key` (lowercased), so the controller can map PR actions. */
    eventKey: string
    /** The stable fingerprint used as the durable idempotency key. */
    deliveryId: string
    /** The account whose secret verified this delivery, when one matched. */
    bitbucketAppId: string | null
    /** The repository's workspace slug, normalized. */
    workspace: string
    /** The repository's canonical web URL, used to find the linked services. */
    repositoryUrl: string | null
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

/** Fixed-length, constant-time comparison of two SHA-256 digests. */
function constantTimeEqual(left: Buffer, right: Buffer): boolean {
    return left.length === right.length && timingSafeEqual(left, right)
}

/** The raw event key, lowercased, with a body-based fallback for relayed fixtures. */
export function bitbucketEventKey(
    headers: Record<string, string | undefined> | undefined,
    body: unknown
): string {
    const header = headers?.['x-event-key']
    if (header !== undefined && header.trim() !== '') {
        return header.trim().toLowerCase()
    }
    const record = asRecord(body)
    if (record === null) return 'unknown'
    if (isRecord(record.push)) return 'repo:push'
    if (isRecord(record.pullrequest)) return 'pullrequest:unknown'
    return 'unknown'
}

/** The repository object Bitbucket repeats on both event families. */
export function bitbucketRepositoryOf(
    body: unknown
): Record<string, unknown> | null {
    const record = asRecord(body)
    return record === null ? null : asRecord(record.repository)
}

/** The repository's workspace slug: `repository.workspace.slug` or `full_name`'s first segment. */
export function bitbucketWorkspaceOf(body: unknown): string | null {
    const repository = bitbucketRepositoryOf(body)
    if (repository === null) return null
    const workspace = asRecord(repository.workspace)
    const slug = workspace?.slug
    if (typeof slug === 'string' && slug.trim() !== '') {
        return normalizeBitbucketWorkspace(slug)
    }
    const fullName = repository.full_name
    if (typeof fullName === 'string' && fullName.includes('/')) {
        const first = fullName.split('/')[0]
        if (first !== undefined && first.trim() !== '') {
            return normalizeBitbucketWorkspace(first)
        }
    }
    return null
}

/** The repository's canonical web URL, or a constructed one from `full_name`. */
export function bitbucketRepositoryUrlOf(body: unknown): string | null {
    const repository = bitbucketRepositoryOf(body)
    if (repository === null) return null
    const links = asRecord(repository.links)
    const html = asRecord(links?.html)
    const href = html?.href
    if (typeof href === 'string' && href.trim() !== '') return href.trim()
    const fullName = repository.full_name
    if (typeof fullName === 'string' && fullName.trim() !== '') {
        return `https://bitbucket.org/${fullName
            .trim()
            .replace(/^\/+/, '')
            .replace(/\/+$/, '')}`
    }
    return null
}

/**
 * A stable delivery fingerprint. Two retries of the same event carry the same
 * repository, refs/commit and PR state, so they collapse; a new commit or a new
 * PR activity produces a different fingerprint and is processed.
 */
export function derivedBitbucketDeliveryId(
    eventKey: string,
    body: unknown
): string {
    const record = asRecord(body)
    const repository = bitbucketRepositoryOf(body)
    const push = record === null ? null : asRecord(record.push)
    const changes = Array.isArray(push?.changes) ? push.changes : []
    const changeFacts: string[] = []
    for (const raw of changes) {
        const change = asRecord(raw)
        if (change === null) continue
        const oldRef = asRecord(change.old)
        const newRef = asRecord(change.new)
        const oldTarget = asRecord(oldRef?.target)
        const newTarget = asRecord(newRef?.target)
        changeFacts.push(
            [
                oldRef?.type,
                oldRef?.name,
                oldTarget?.hash,
                newRef?.type,
                newRef?.name,
                newTarget?.hash,
                change.closed === true ? 'closed' : '',
                change.forced === true ? 'forced' : '',
            ]
                .filter((value) => value !== undefined && value !== '')
                .map(String)
                .join(',')
        )
    }
    const pullRequest = record === null ? null : asRecord(record.pullrequest)
    const source = asRecord(pullRequest?.source)
    const sourceCommit = asRecord(source?.commit)
    const identity = pullRequest
        ? [
              repository?.uuid ?? repository?.full_name,
              pullRequest.id,
              pullRequest.state,
              pullRequest.updated_on,
              sourceCommit?.hash,
          ]
              .filter((value) => value !== undefined && value !== null)
              .map(String)
              .join('|')
        : [repository?.uuid ?? repository?.full_name, ...changeFacts]
              .filter((value) => value !== undefined && value !== null)
              .map(String)
              .join('|')
    const material =
        identity === ''
            ? `${eventKey}:${JSON.stringify(body ?? null)}`
            : `${eventKey}:${identity}`
    return `derived:${createHash('sha256').update(material).digest('hex')}`
}

/** `sha256=<hex>` (and a bare 64-char hex for relays) → the hex digest, or null. */
function signatureDigest(signature: string | undefined): Buffer | null {
    if (signature === undefined) return null
    const value = signature.trim()
    if (value === '') return null
    const hex = value.startsWith('sha256=')
        ? value.slice('sha256='.length)
        : value
    return /^[a-fA-F0-9]{64}$/.test(hex)
        ? Buffer.from(hex.toLowerCase(), 'hex')
        : null
}

/** The signature header Bitbucket sent; GitHub's spelling is accepted as a fallback. */
function signatureOf(
    headers: Record<string, string | undefined> | undefined
): string | undefined {
    return headers?.['x-hub-signature'] ?? headers?.['x-hub-signature-256']
}

/**
 * Guard one Bitbucket delivery:
 *  - require the raw body and an HMAC signature,
 *  - verify against every active account's secret (constant time, no early exit),
 *  - require the repository's workspace to match the account whose secret matched,
 *  - claim the delivery durably before the handler dispatches it.
 */
export const guardBitbucketWebhook = Effect.fn('bitbucketWebhookAuth')(
    function* (
        input: BitbucketWebhookInput,
        rawBody: Buffer | string | undefined
    ) {
        const store = yield* BitbucketAppsStore
        const headers = input.headers ?? {}
        const eventKey = bitbucketEventKey(headers, input.body)
        const eventType = normalizeBitbucketEventKey(eventKey)
        const deliveryId = derivedBitbucketDeliveryId(eventKey, input.body)
        const workspace = bitbucketWorkspaceOf(input.body)
        const repositoryUrl = bitbucketRepositoryUrlOf(input.body)

        const accounts = yield* store.findActiveWebhookAccounts()
        if (accounts.length === 0) {
            yield* Effect.logWarning(
                `Bitbucket webhook delivery ${deliveryId} rejected: no account has a webhook secret configured (fail closed)`
            )
            return yield* new FleetUnauthorized({
                reason: 'Webhook secret is not configured',
            })
        }

        const signature = signatureOf(headers)
        const provided = signatureDigest(signature)
        if (provided === null) {
            yield* Effect.logWarning(
                `Bitbucket webhook delivery ${deliveryId} rejected: missing or malformed X-Hub-Signature`
            )
            return yield* new FleetUnauthorized({
                reason: 'Missing or invalid X-Hub-Signature header',
            })
        }

        if (rawBody === undefined) {
            yield* Effect.logWarning(
                `Bitbucket webhook delivery ${deliveryId} rejected: the raw body is unavailable`
            )
            return yield* new FleetUnauthorized({
                reason: 'Raw webhook body is unavailable',
            })
        }
        const raw =
            typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody

        // Compare against EVERY account (no early exit) so a valid signature for one
        // workspace is not distinguishable by timing from an invalid one.
        const matching: typeof accounts = []
        for (const account of accounts) {
            const expected = createHmac('sha256', account.webhookSecret)
                .update(raw)
                .digest()
            if (constantTimeEqual(expected, provided)) matching.push(account)
        }
        if (matching.length === 0) {
            yield* Effect.logWarning(
                `Bitbucket webhook delivery ${deliveryId} rejected: signature does not match any active account`
            )
            return yield* new FleetUnauthorized({
                reason: 'Invalid webhook signature',
            })
        }

        if (workspace === null) {
            yield* Effect.logWarning(
                `Bitbucket webhook delivery ${deliveryId} rejected: payload names no repository workspace`
            )
            return yield* new FleetUnauthorized({
                reason: 'Webhook payload names no repository workspace',
            })
        }
        const account = matching.find(
            (candidate) => candidate.workspace === workspace
        )
        if (account === undefined) {
            // The secret is per webhook, not a licence to speak for every workspace
            // the platform knows. Fail closed instead of dispatching a project the
            // matching account does not own.
            yield* Effect.logWarning(
                `Bitbucket webhook delivery ${deliveryId} rejected: signature matched an account but workspace ${workspace} is not under it`
            )
            return yield* new FleetUnauthorized({
                reason: 'Invalid webhook signature for workspace',
            })
        }

        const claimed = yield* store.claimWebhookDelivery({
            appId: account.id,
            event: eventType,
            deliveryId,
            payload: input.body,
        })
        if (!claimed) {
            yield* Effect.logWarning(
                `Duplicate Bitbucket webhook delivery ignored: ${deliveryId}`
            )
            return {
                eventType,
                eventKey,
                deliveryId,
                bitbucketAppId: account.id,
                workspace,
                repositoryUrl,
                skippedReason: 'duplicate_delivery',
            } satisfies BitbucketWebhookContext
        }

        return {
            eventType,
            eventKey,
            deliveryId,
            bitbucketAppId: account.id,
            workspace,
            repositoryUrl,
        } satisfies BitbucketWebhookContext
    }
)
