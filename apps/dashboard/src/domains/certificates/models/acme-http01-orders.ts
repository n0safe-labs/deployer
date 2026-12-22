/**
 * ACME HTTP-01 order screen helpers (pure).
 *
 * Sits beside the existing status/refusal model without changing it: form
 * validation, exact start-input payloads, checkpoint/backoff timing, the active
 * challenge projection and persisted attempt rows. No helper ever reads a
 * private key; free text passes through the existing secret-block redactor.
 */
import type {
    AcmeHttp01AttemptView,
    AcmeHttp01Checkpoint,
    AcmeHttp01OrderStatus,
    AcmeHttp01OrderView,
    AcmeHttp01OwnerKind,
    AcmeHttp01StartInput,
} from '@deployer/bff-contracts/modules/acme-http01/schemas'
import type { Tone } from '@deployer/ui/dashboard'

import { copy } from '../copy'
import {
    ACME_HTTP01_STATUS,
    acmeHttp01Failure,
    acmeHttp01OrderCard,
    acmeHttp01OrderExpiry,
    acmeHttp01RunMetadata,
    safeAcmeHttp01Text,
    type AcmeHttp01ExpiryView,
    type AcmeHttp01FailureView,
    type AcmeHttp01OrderCard,
} from './acme-http01'
import { isCertificateHostname, normalizeHostInput } from './management'

// ─── Start / cancel forms ────────────────────────────────────────────────

export type AcmeHttp01StartFormValues = {
    idempotencyKey: string
    domains: string
    hostname: string
    ownerKind: string
    ownerId: string
    contactEmail: string
    directoryUrl: string
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const OWNER_KINDS: readonly AcmeHttp01OwnerKind[] = [
    'status_page_custom_domain',
    'custom_certificate',
]

function isAcmeHttp01OwnerKind(value: string): value is AcmeHttp01OwnerKind {
    return (OWNER_KINDS as readonly string[]).includes(value)
}

function isHttpsDirectoryUrl(value: string): boolean {
    if (value.length > 2048) return false
    try {
        const url = new URL(value)
        return url.protocol === 'https:'
    } catch {
        return false
    }
}

export function emptyAcmeHttp01StartForm(
    idempotencyKey = ''
): AcmeHttp01StartFormValues {
    return {
        idempotencyKey,
        domains: '',
        hostname: '',
        ownerKind: '',
        ownerId: '',
        contactEmail: '',
        directoryUrl: '',
    }
}

/** A fresh idempotency key for one start-form mount; stable for its retries. */
export function acmeHttp01IdempotencyKey(): string {
    const cryptoApi = globalThis.crypto
    if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === 'function') {
        return `dashboard-acme-http01:${cryptoApi.randomUUID()}`
    }
    return `dashboard-acme-http01:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Split a comma/newline/space-separated domain field into normalized unique hosts. */
export function parseAcmeHttp01Domains(text: string): string[] {
    const domains: string[] = []
    for (const part of text.split(/[\s,]+/)) {
        const normalized = normalizeHostInput(part)
        if (normalized === '' || domains.includes(normalized)) continue
        domains.push(normalized)
    }
    return domains
}

export function acmeHttp01StartFormErrors(
    values: AcmeHttp01StartFormValues
): Partial<Record<keyof AcmeHttp01StartFormValues, string>> {
    const errors: Partial<Record<keyof AcmeHttp01StartFormValues, string>> = {}
    const key = values.idempotencyKey.trim()
    if (key === '') {
        errors.idempotencyKey = copy.acmeHttp01.validation.idempotencyRequired
    } else if (key.length > 200) {
        errors.idempotencyKey = copy.acmeHttp01.validation.idempotencyTooLong
    }

    const domains = parseAcmeHttp01Domains(values.domains)
    if (domains.length === 0) {
        errors.domains = copy.acmeHttp01.validation.domainsRequired
    } else if (domains.length > 100) {
        errors.domains = copy.acmeHttp01.validation.domainsTooMany
    } else {
        const wildcard = domains.find((domain) => domain.startsWith('*.'))
        if (wildcard !== undefined) {
            errors.domains =
                copy.acmeHttp01.validation.wildcardUnsupported(wildcard)
        } else {
            const invalid = domains.find(
                (domain) => !isCertificateHostname(domain)
            )
            if (invalid !== undefined) {
                errors.domains =
                    copy.acmeHttp01.validation.domainInvalid(invalid)
            }
        }
    }

    const hostname = normalizeHostInput(values.hostname)
    if (hostname !== '') {
        if (hostname.startsWith('*.')) {
            errors.hostname = copy.acmeHttp01.validation.hostnameWildcard
        } else if (!isCertificateHostname(hostname)) {
            errors.hostname = copy.acmeHttp01.validation.hostnameInvalid
        }
    }

    if (values.ownerKind !== '' && !isAcmeHttp01OwnerKind(values.ownerKind)) {
        errors.ownerKind = copy.acmeHttp01.validation.ownerKindInvalid
    }

    if (values.ownerId.trim().length > 200) {
        errors.ownerId = copy.acmeHttp01.validation.ownerIdTooLong
    }

    const email = values.contactEmail.trim()
    if (email !== '' && (email.length > 320 || !EMAIL.test(email))) {
        errors.contactEmail = copy.acmeHttp01.validation.emailInvalid
    }

    const directory = values.directoryUrl.trim()
    if (directory !== '' && !isHttpsDirectoryUrl(directory)) {
        errors.directoryUrl = copy.acmeHttp01.validation.directoryUrlInvalid
    }

    return errors
}

export function acmeHttp01StartPayload(
    values: AcmeHttp01StartFormValues
): AcmeHttp01StartInput {
    const hostname = normalizeHostInput(values.hostname)
    const ownerKind = isAcmeHttp01OwnerKind(values.ownerKind)
        ? values.ownerKind
        : undefined
    const ownerId = values.ownerId.trim()
    const contactEmail = values.contactEmail.trim()
    const directoryUrl = values.directoryUrl.trim()
    return {
        idempotencyKey: values.idempotencyKey.trim(),
        domains: parseAcmeHttp01Domains(values.domains),
        ...(hostname === '' ? {} : { hostname }),
        ...(ownerKind === undefined ? {} : { ownerKind }),
        ...(ownerId === '' ? {} : { ownerId }),
        ...(contactEmail === '' ? {} : { contactEmail }),
        ...(directoryUrl === '' ? {} : { directoryUrl }),
    }
}

export type AcmeHttp01CancelFormValues = { reason: string }

export function emptyAcmeHttp01CancelForm(): AcmeHttp01CancelFormValues {
    return { reason: '' }
}

export function acmeHttp01CancelFormErrors(
    values: AcmeHttp01CancelFormValues
): Partial<Record<keyof AcmeHttp01CancelFormValues, string>> {
    return values.reason.trim().length > 500
        ? { reason: copy.acmeHttp01.validation.reasonTooLong }
        : {}
}

export type AcmeHttp01CancelRequest = {
    params: { id: string }
    body: { reason?: string }
}

export function acmeHttp01CancelRequest(
    id: string,
    values: AcmeHttp01CancelFormValues
): AcmeHttp01CancelRequest {
    const reason = values.reason.trim()
    return {
        params: { id },
        body: reason === '' ? {} : { reason },
    }
}

// ─── Timing: checkpoint, expiry and CA backoff ───────────────────────────

const CHECKPOINT_RANK: Record<AcmeHttp01Checkpoint, number> = {
    created: 0,
    account_ready: 1,
    order_created: 2,
    authorization_fetched: 3,
    challenge_ready: 4,
    challenge_responded: 5,
    authorized: 6,
    finalized: 7,
    certificate_downloaded: 8,
    completed: 9,
}

function parseTime(value: string | null | undefined): number | null {
    if (value === null || value === undefined || value === '') return null
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? null : parsed
}

export function formatAcmeHttp01Duration(ms: number): string {
    const seconds = Math.floor(Math.max(0, ms) / 1000)
    if (seconds < 60) return `${String(seconds)}s`
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${String(minutes)}m`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) {
        const rest = minutes % 60
        return rest === 0
            ? `${String(hours)}h`
            : `${String(hours)}h ${String(rest)}m`
    }
    const days = Math.floor(hours / 24)
    const rest = hours % 24
    return rest === 0 ? `${String(days)}d` : `${String(days)}d ${String(rest)}h`
}

export type AcmeHttp01BackoffState = 'none' | 'waiting' | 'ready' | 'unreadable'

export type AcmeHttp01BackoffView = {
    readonly state: AcmeHttp01BackoffState
    readonly tone: Tone
    readonly word: string
    readonly detail: string
    readonly until: string | null
    readonly remainingMs: number | null
    readonly retryAfter: string | null
    readonly backoffUntil: string | null
    readonly rateLimitRetries: number
    readonly retries: number
    readonly nextPollAt: string | null
    readonly lastPolledAt: string | null
}

export function acmeHttp01BackoffView(
    order: Pick<
        AcmeHttp01OrderView,
        | 'attemptCount'
        | 'checkpoint'
        | 'retryAfter'
        | 'backoffUntil'
        | 'expiresAt'
        | 'runMetadata'
        | 'completedAt'
    >,
    now: number
): AcmeHttp01BackoffView {
    const run = acmeHttp01RunMetadata(order)
    const base = {
        retryAfter: order.retryAfter,
        backoffUntil: order.backoffUntil,
        rateLimitRetries: run.rateLimitRetries,
        retries: run.retries,
        nextPollAt: run.nextPollAt,
        lastPolledAt: run.lastPolledAt,
    }
    const until = order.backoffUntil ?? order.retryAfter
    if (until === null) {
        return {
            ...base,
            state: 'none',
            tone: 'idle',
            word: copy.acmeHttp01.backoff.noneWord,
            detail: copy.acmeHttp01.backoff.noneDetail,
            until: null,
            remainingMs: null,
        }
    }
    const parsed = parseTime(until)
    if (parsed === null) {
        return {
            ...base,
            state: 'unreadable',
            tone: 'idle',
            word: copy.acmeHttp01.backoff.unreadableWord,
            detail: copy.acmeHttp01.backoff.unreadableDetail,
            until,
            remainingMs: null,
        }
    }
    if (parsed <= now) {
        return {
            ...base,
            state: 'ready',
            tone: 'live',
            word: copy.acmeHttp01.backoff.readyWord,
            detail: copy.acmeHttp01.backoff.readyDetail,
            until,
            remainingMs: 0,
        }
    }
    const remainingMs = parsed - now
    return {
        ...base,
        state: 'waiting',
        tone: 'motion',
        word: copy.acmeHttp01.backoff.waitingWord,
        detail: copy.acmeHttp01.backoff.waitingDetail(
            formatAcmeHttp01Duration(remainingMs)
        ),
        until,
        remainingMs,
    }
}

export type AcmeHttp01OrderTiming = {
    readonly checkpoint: AcmeHttp01Checkpoint
    readonly checkpointWord: string
    readonly expiry: AcmeHttp01ExpiryView
    readonly backoff: AcmeHttp01BackoffView
    readonly active: boolean
    readonly attemptCount: number
    readonly retries: number
    readonly rateLimitRetries: number
    readonly lastPolledAt: string | null
    readonly nextPollAt: string | null
}

function isActiveStatus(status: AcmeHttp01OrderStatus): boolean {
    return status === 'pending' || status === 'ready' || status === 'processing'
}

export function acmeHttp01OrderTiming(
    order: Pick<
        AcmeHttp01OrderView,
        | 'status'
        | 'checkpoint'
        | 'attemptCount'
        | 'retryAfter'
        | 'backoffUntil'
        | 'expiresAt'
        | 'runMetadata'
        | 'completedAt'
    >,
    now: number
): AcmeHttp01OrderTiming {
    const run = acmeHttp01RunMetadata(order)
    return {
        checkpoint: order.checkpoint,
        checkpointWord:
            copy.acmeHttp01.checkpoints[order.checkpoint] ?? order.checkpoint,
        expiry: acmeHttp01OrderExpiry(order, now),
        backoff: acmeHttp01BackoffView(order, now),
        active: isActiveStatus(order.status),
        attemptCount: run.attemptCount,
        retries: run.retries,
        rateLimitRetries: run.rateLimitRetries,
        lastPolledAt: run.lastPolledAt,
        nextPollAt: run.nextPollAt,
    }
}

// ─── Active challenge projection ─────────────────────────────────────────

export type AcmeHttp01ChallengeState =
    | 'pending'
    | 'ready'
    | 'responded'
    | 'validated'
    | 'expired'
    | 'revoked'
    | 'consumed'

export type AcmeHttp01ChallengeExpiryView = {
    readonly expiresAt: string | null
    readonly source: 'challenge' | 'order' | null
    readonly sourceLabel: string
    readonly msLeft: number | null
    readonly expired: boolean
    readonly tone: Tone
    readonly word: string
}

export type AcmeHttp01ChallengeView = {
    readonly state: AcmeHttp01ChallengeState
    readonly tone: Tone
    readonly word: string
    readonly detail: string
    readonly token: string | null
    readonly path: string | null
    readonly expiry: AcmeHttp01ChallengeExpiryView
    readonly readyAt: string | null
    readonly respondedAt: string | null
}

const CHALLENGE_TONE: Record<AcmeHttp01ChallengeState, Tone> = {
    pending: 'idle',
    ready: 'motion',
    responded: 'motion',
    validated: 'live',
    expired: 'fault',
    revoked: 'fault',
    consumed: 'live',
}

function stringField(
    record: Readonly<Record<string, unknown>>,
    keys: readonly string[]
): string | null {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === 'string' && value.trim() !== '') return value
    }
    return null
}

function challengeExpiryView(
    expiresAt: string | null,
    source: 'challenge' | 'order' | null,
    now: number
): AcmeHttp01ChallengeExpiryView {
    if (expiresAt === null) {
        return {
            expiresAt: null,
            source: null,
            sourceLabel: copy.acmeHttp01.challenge.expirySourceNone,
            msLeft: null,
            expired: false,
            tone: 'idle',
            word: copy.acmeHttp01.challenge.expirySourceNone,
        }
    }
    const sourceLabel =
        source === 'challenge'
            ? copy.acmeHttp01.challenge.expirySourceChallenge
            : copy.acmeHttp01.challenge.expirySourceOrder
    const parsed = parseTime(expiresAt)
    if (parsed === null) {
        return {
            expiresAt,
            source,
            sourceLabel,
            msLeft: null,
            expired: false,
            tone: 'idle',
            word: copy.acmeHttp01.challenge.expiryUnreadable,
        }
    }
    const msLeft = parsed - now
    if (msLeft <= 0) {
        return {
            expiresAt,
            source,
            sourceLabel,
            msLeft,
            expired: true,
            tone: 'fault',
            word: copy.acmeHttp01.challenge.expiredWord,
        }
    }
    return {
        expiresAt,
        source,
        sourceLabel,
        msLeft,
        expired: false,
        tone: msLeft < 12 * 3_600_000 ? 'motion' : 'idle',
        word: copy.acmeHttp01.challenge.expiryWord(
            formatAcmeHttp01Duration(msLeft)
        ),
    }
}

export function acmeHttp01ChallengeView(
    order: Pick<
        AcmeHttp01OrderView,
        | 'status'
        | 'checkpoint'
        | 'expiresAt'
        | 'refusalCode'
        | 'refusalDependency'
        | 'refusalDetail'
        | 'error'
        | 'runMetadata'
    >,
    now: number
): AcmeHttp01ChallengeView {
    const metadata = order.runMetadata
    const rawToken = stringField(metadata, [
        'challengeToken',
        'token',
        'activeChallengeToken',
    ])
    const token = rawToken === null ? null : safeAcmeHttp01Text(rawToken, 255)
    const usableToken =
        token !== null && /^[A-Za-z0-9._~-]+$/.test(token) ? token : null
    const rawChallengeExpiry = stringField(metadata, [
        'challengeExpiresAt',
        'challengeTokenExpiresAt',
        'tokenExpiresAt',
    ])
    const challengeExpiresAt =
        rawChallengeExpiry === null
            ? null
            : safeAcmeHttp01Text(rawChallengeExpiry, 100)
    const expiry =
        challengeExpiresAt !== null
            ? challengeExpiryView(challengeExpiresAt, 'challenge', now)
            : challengeExpiryView(order.expiresAt, 'order', now)
    const readyAt = safeAcmeHttp01Text(
        stringField(metadata, ['challengeReadyAt']),
        100
    )
    const respondedAt = safeAcmeHttp01Text(
        stringField(metadata, ['challengeRespondedAt']),
        100
    )

    const rank = CHECKPOINT_RANK[order.checkpoint] ?? 0
    const failure = acmeHttp01Failure(order)
    let state: AcmeHttp01ChallengeState
    if (order.status === 'valid') {
        state = 'consumed'
    } else if (
        order.status === 'failed' ||
        order.status === 'refused' ||
        order.status === 'invalid' ||
        order.status === 'expired'
    ) {
        state = 'revoked'
    } else if (expiry.expired) {
        state = 'expired'
    } else if (rank >= CHECKPOINT_RANK.authorized) {
        state = 'validated'
    } else if (rank >= CHECKPOINT_RANK.challenge_responded) {
        state = 'responded'
    } else if (rank >= CHECKPOINT_RANK.challenge_ready) {
        state = 'ready'
    } else {
        state = 'pending'
    }

    const detail =
        state === 'revoked'
            ? (failure?.hint ?? copy.acmeHttp01.challenge.details.revoked)
            : copy.acmeHttp01.challenge.details[state]
    const path =
        (state === 'ready' || state === 'responded') && usableToken !== null
            ? `/.well-known/acme-challenge/${usableToken}`
            : null

    return {
        state,
        tone: CHALLENGE_TONE[state],
        word: copy.acmeHttp01.challenge.states[state],
        detail,
        token,
        path,
        expiry,
        readyAt,
        respondedAt,
    }
}

// ─── Attempts ledger projection ──────────────────────────────────────────

export const ACME_HTTP01_ATTEMPT_KIND: Record<
    AcmeHttp01AttemptView['kind'],
    { tone: Tone; word: string }
> = {
    attempt: { tone: 'motion', word: copy.acmeHttp01.catalog.kind.attempt },
    transition: {
        tone: 'idle',
        word: copy.acmeHttp01.catalog.kind.transition,
    },
    refusal: { tone: 'fault', word: copy.acmeHttp01.catalog.kind.refusal },
    retry: { tone: 'motion', word: copy.acmeHttp01.catalog.kind.retry },
    rate_limited: {
        tone: 'motion',
        word: copy.acmeHttp01.catalog.kind.rate_limited,
    },
    poll: { tone: 'idle', word: copy.acmeHttp01.catalog.kind.poll },
    cancel: { tone: 'idle', word: copy.acmeHttp01.catalog.kind.cancel },
}

export type AcmeHttp01AttemptRow = {
    readonly id: string
    readonly attemptNumber: number
    readonly kind: AcmeHttp01AttemptView['kind']
    readonly kindWord: string
    readonly kindTone: Tone
    readonly step: string
    readonly orderStatus: AcmeHttp01OrderStatus | null
    readonly orderStatusWord: string | null
    readonly orderStatusTone: Tone | null
    readonly refusal: AcmeHttp01FailureView | null
    readonly refusalCode: string | null
    readonly refusalDependency: string | null
    readonly refusalDetail: string | null
    readonly manualPath: string | null
    readonly actorId: string | null
    readonly occurredAt: string
}

export function acmeHttp01AttemptRow(
    attempt: AcmeHttp01AttemptView
): AcmeHttp01AttemptRow {
    const kind = ACME_HTTP01_ATTEMPT_KIND[attempt.kind]
    const hasRefusal =
        attempt.kind === 'refusal' ||
        attempt.refusalCode !== null ||
        attempt.refusalDetail !== null ||
        attempt.error !== null
    const refusal = hasRefusal
        ? acmeHttp01Failure({
              status:
                  attempt.kind === 'refusal'
                      ? 'refused'
                      : (attempt.orderStatus ?? 'failed'),
              refusalCode: attempt.refusalCode,
              refusalDependency: attempt.refusalDependency,
              refusalDetail: attempt.refusalDetail,
              error: attempt.error,
          })
        : null
    const status =
        attempt.orderStatus === null
            ? null
            : (ACME_HTTP01_STATUS[attempt.orderStatus] ?? null)
    return {
        id: attempt.id,
        attemptNumber: attempt.attemptNumber,
        kind: attempt.kind,
        kindWord: kind.word,
        kindTone: kind.tone,
        step: safeAcmeHttp01Text(attempt.step, 64) ?? attempt.step,
        orderStatus: attempt.orderStatus,
        orderStatusWord: status?.word ?? null,
        orderStatusTone: status?.tone ?? null,
        refusal,
        refusalCode: safeAcmeHttp01Text(attempt.refusalCode, 120),
        refusalDependency:
            refusal?.dependency ??
            safeAcmeHttp01Text(attempt.refusalDependency, 200),
        refusalDetail: safeAcmeHttp01Text(
            attempt.refusalDetail ?? attempt.error,
            500
        ),
        manualPath: refusal?.manualPath ?? null,
        actorId: safeAcmeHttp01Text(attempt.actorId, 200),
        occurredAt: attempt.occurredAt,
    }
}

export function acmeHttp01AttemptRows(
    attempts: readonly AcmeHttp01AttemptView[]
): AcmeHttp01AttemptRow[] {
    return attempts.map(acmeHttp01AttemptRow)
}

// ─── List/detail order row ───────────────────────────────────────────────

export type AcmeHttp01OrderRow = AcmeHttp01OrderCard & {
    readonly checkpointWord: string
    readonly ownerLabel: string
    readonly timing: AcmeHttp01OrderTiming
    readonly challenge: AcmeHttp01ChallengeView
}

export function acmeHttp01OwnerLabel(order: {
    readonly ownerKind: AcmeHttp01OwnerKind | null
    readonly ownerId: string | null
}): string {
    const ownerKindLabel =
        order.ownerKind === null
            ? null
            : copy.acmeHttp01.ownerKinds[order.ownerKind]
    const ownerId = safeAcmeHttp01Text(order.ownerId, 200)
    if (ownerKindLabel === null && ownerId === null) {
        return copy.acmeHttp01.ownerNotSet
    }
    if (ownerKindLabel === null) return ownerId ?? copy.acmeHttp01.ownerNotSet
    if (ownerId === null) return ownerKindLabel
    return `${ownerKindLabel} · ${ownerId}`
}

export function acmeHttp01OrderRow(
    order: AcmeHttp01OrderView,
    now: number
): AcmeHttp01OrderRow {
    const card = acmeHttp01OrderCard(order, now)
    return {
        ...card,
        checkpointWord:
            copy.acmeHttp01.checkpoints[order.checkpoint] ?? order.checkpoint,
        ownerLabel: acmeHttp01OwnerLabel(order),
        timing: acmeHttp01OrderTiming(order, now),
        challenge: acmeHttp01ChallengeView(order, now),
    }
}
