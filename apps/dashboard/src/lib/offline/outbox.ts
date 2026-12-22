/**
 * The offline action outbox: a bounded, versioned ledger of safe actions taken
 * without a network, plus the online replay that revalidates and sends them.
 *
 * Only the closed allowlist below may be queued. Deploy, rollback, delete and
 * every unknown kind are refused with a typed refusal — never queued and never
 * reported as success. A queued item is only reported as `succeeded` after the
 * server mutation resolves; until then it is queued/in-flight/retrying/failed.
 *
 * ── IDEMPOTENCY ────────────────────────────────────────────────────────────
 * Every item carries a deterministic `idempotencyKey` derived from its kind and
 * canonical payload, stable across retries and reloads. The current BFF
 * contracts (`comments.create`, `inbox.approvalDecide`, `inbox.incidentAck`)
 * carry no `Idempotency-Key` field or header, so executors do not invent server
 * support: they pass the whole item to the handler and rely on the fresh
 * revalidation before replay. A future contract that accepts the key can forward
 * `item.idempotencyKey` without changing this engine.
 */

import { offlineRefusalFromError, OFFLINE_READ_ONLY_MESSAGE } from './policy'

export type CommentResourceKind = 'project' | 'service' | 'release' | 'incident'

export interface CommentCreatePayload {
    readonly projectId?: string | null
    readonly resourceKind: CommentResourceKind
    readonly resourceId: string
    readonly body: string
    readonly mentionUserIds?: readonly string[]
}

export interface ApprovalDecidePayload {
    readonly approvalId: string
    readonly decision: 'approve' | 'deny'
    readonly reason?: string
}

export interface IncidentAckPayload {
    readonly incidentId: string
}

export interface OutboxPayloadByKind {
    readonly 'comment.create': CommentCreatePayload
    readonly 'approval.decide': ApprovalDecidePayload
    readonly 'incident.ack': IncidentAckPayload
}

export type QueueableOutboxKind = keyof OutboxPayloadByKind
export type QueueableOutboxPayload = OutboxPayloadByKind[QueueableOutboxKind]

export const QUEUEABLE_OUTBOX_KINDS: readonly QueueableOutboxKind[] = [
    'comment.create',
    'approval.decide',
    'incident.ack',
]

/** Actions that stay online-only by policy: never on the allowlist. */
export const ONLINE_ONLY_ACTIONS = ['deploy', 'rollback', 'delete'] as const

export const OUTBOX_STATUSES = [
    'queued',
    'inflight',
    'retrying',
    'failed',
    'expired',
    'conflict',
    'succeeded',
] as const
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number]

export interface OutboxItemBase<K extends QueueableOutboxKind, P> {
    readonly id: string
    readonly kind: K
    readonly payload: P
    readonly idempotencyKey: string
    readonly createdAt: string
    readonly expiresAt: string
    readonly attempts: number
    readonly status: OutboxStatus
    readonly lastError: string | null
}

export type CommentCreateOutboxItem = OutboxItemBase<
    'comment.create',
    CommentCreatePayload
>
export type ApprovalDecideOutboxItem = OutboxItemBase<
    'approval.decide',
    ApprovalDecidePayload
>
export type IncidentAckOutboxItem = OutboxItemBase<
    'incident.ack',
    IncidentAckPayload
>
export type OutboxItem =
    CommentCreateOutboxItem | ApprovalDecideOutboxItem | IncidentAckOutboxItem

export const OUTBOX_STORAGE_KEY = 'deployer.offline-outbox.v1'
export const OUTBOX_STORAGE_VERSION = 1
export const OUTBOX_MAX_ITEMS = 50
export const OUTBOX_MAX_ATTEMPTS = 3
export const OUTBOX_BACKOFF_BASE_MS = 5_000
export const OUTBOX_BACKOFF_MAX_MS = 120_000

export const OUTBOX_DEFAULT_TTL_MS: Record<QueueableOutboxKind, number> = {
    'comment.create': 24 * 60 * 60 * 1000,
    'approval.decide': 10 * 60 * 1000,
    'incident.ack': 15 * 60 * 1000,
}

export const OUTBOX_EXPIRED_MESSAGE =
    'Expired before it could be sent. The target may have changed; nothing was sent.'

export type OutboxRefusalCode =
    | 'offline_online_only'
    | 'offline_action_not_queueable'
    | 'offline_action_invalid'
    | 'outbox_full'

export interface OutboxRefusal {
    readonly ok: false
    readonly code: OutboxRefusalCode
    readonly kind: string
    readonly message: string
}

export const OUTBOX_REFUSAL_MESSAGES: Record<OutboxRefusalCode, string> = {
    offline_online_only:
        'Deploy, rollback and delete stay online-only and are never queued. Reconnect, then run the action.',
    offline_action_not_queueable:
        'This action is not on the offline queue allowlist and was not queued. Reconnect, then try again.',
    offline_action_invalid:
        'This action could not be queued because its details are incomplete or unrecognised.',
    outbox_full:
        'The offline queue is full of unsent actions. Reconnect or remove an item, then try again.',
}

export class OutboxRefusalError extends Error {
    readonly code: OutboxRefusalCode
    readonly kind: string

    constructor(refusal: OutboxRefusal) {
        super(refusal.message)
        this.name = 'OutboxRefusalError'
        this.code = refusal.code
        this.kind = refusal.kind
    }
}

function refusal(code: OutboxRefusalCode, kind: string): OutboxRefusal {
    return {
        ok: false,
        code,
        kind,
        message: OUTBOX_REFUSAL_MESSAGES[code],
    }
}

/** Whether `kind` is one of the closed safe allowlist entries. */
export function isQueueableKind(kind: string): kind is QueueableOutboxKind {
    return (QUEUEABLE_OUTBOX_KINDS as readonly string[]).includes(kind)
}

/** Whether a kind names deploy/rollback/delete (including scoped `x.delete` names). */
export function isOnlineOnlyKind(kind: string): boolean {
    const lower = kind.toLowerCase()
    return ONLINE_ONLY_ACTIONS.some(
        (action) =>
            lower === action ||
            lower.startsWith(`${action}.`) ||
            lower.endsWith(`.${action}`) ||
            lower.includes(`.${action}.`)
    )
}

/**
 * The typed refusal for a kind, or `null` when the kind is queueable.
 * Deploy/rollback/delete get the online-only refusal; anything else outside
 * the allowlist gets the not-queueable refusal.
 */
export function checkQueueableKind(kind: string): OutboxRefusal | null {
    if (isQueueableKind(kind)) return null
    return refusal(
        isOnlineOnlyKind(kind)
            ? 'offline_online_only'
            : 'offline_action_not_queueable',
        kind
    )
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function onlyKeys(
    record: Record<string, unknown>,
    allowed: readonly string[]
): boolean {
    return Object.keys(record).every((key) => allowed.includes(key))
}

function isBoundedString(value: unknown, maxLength: number): value is string {
    return (
        typeof value === 'string' &&
        value.trim() !== '' &&
        value.length <= maxLength
    )
}

const COMMENT_RESOURCE_KINDS: readonly CommentResourceKind[] = [
    'project',
    'service',
    'release',
    'incident',
]

function parseCommentPayload(value: unknown): CommentCreatePayload | null {
    if (
        !isRecord(value) ||
        !onlyKeys(value, [
            'projectId',
            'resourceKind',
            'resourceId',
            'body',
            'mentionUserIds',
        ])
    ) {
        return null
    }
    const resourceKind = value.resourceKind
    if (
        typeof resourceKind !== 'string' ||
        !(COMMENT_RESOURCE_KINDS as readonly string[]).includes(resourceKind)
    ) {
        return null
    }
    if (!isBoundedString(value.resourceId, 300)) return null
    if (typeof value.body !== 'string') return null
    const body = value.body.trim()
    if (body.length === 0 || body.length > 4000) return null
    const projectId = value.projectId
    if (
        projectId !== undefined &&
        projectId !== null &&
        !isBoundedString(projectId, 300)
    ) {
        return null
    }
    if (resourceKind !== 'incident' && !isBoundedString(projectId, 300)) {
        return null
    }
    let mentionUserIds: string[] | undefined
    if (value.mentionUserIds !== undefined) {
        if (
            !Array.isArray(value.mentionUserIds) ||
            value.mentionUserIds.length > 50 ||
            !value.mentionUserIds.every((id) => isBoundedString(id, 200))
        ) {
            return null
        }
        if (value.mentionUserIds.length > 0) {
            mentionUserIds = [...value.mentionUserIds] as string[]
        }
    }
    return {
        ...(projectId === undefined
            ? {}
            : { projectId: projectId as string | null }),
        resourceKind: resourceKind as CommentResourceKind,
        resourceId: value.resourceId,
        body,
        ...(mentionUserIds === undefined ? {} : { mentionUserIds }),
    }
}

function parseApprovalPayload(value: unknown): ApprovalDecidePayload | null {
    if (
        !isRecord(value) ||
        !onlyKeys(value, ['approvalId', 'decision', 'reason'])
    ) {
        return null
    }
    if (!isBoundedString(value.approvalId, 300)) return null
    const decision = value.decision
    if (decision !== 'approve' && decision !== 'deny') return null
    if (value.reason !== undefined) {
        if (typeof value.reason !== 'string') return null
        const reason = value.reason.trim()
        if (reason.length === 0 || reason.length > 500) return null
        return { approvalId: value.approvalId, decision, reason }
    }
    return { approvalId: value.approvalId, decision }
}

function parseIncidentAckPayload(value: unknown): IncidentAckPayload | null {
    if (!isRecord(value) || !onlyKeys(value, ['incidentId'])) return null
    if (!isBoundedString(value.incidentId, 300)) return null
    return { incidentId: value.incidentId }
}

export function validateOutboxPayload<K extends QueueableOutboxKind>(
    kind: K,
    payload: unknown
): OutboxPayloadByKind[K] | null
export function validateOutboxPayload(
    kind: string,
    payload: unknown
): QueueableOutboxPayload | null
export function validateOutboxPayload(
    kind: string,
    payload: unknown
): QueueableOutboxPayload | null {
    switch (kind) {
        case 'comment.create':
            return parseCommentPayload(payload)
        case 'approval.decide':
            return parseApprovalPayload(payload)
        case 'incident.ack':
            return parseIncidentAckPayload(payload)
        default:
            return null
    }
}

function canonicalValue(value: unknown): string {
    if (value === null) return 'null'
    if (typeof value === 'string' || typeof value === 'boolean') {
        return JSON.stringify(value)
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? JSON.stringify(value) : 'null'
    }
    if (Array.isArray(value)) {
        return `[${value.map(canonicalValue).join(',')}]`
    }
    if (typeof value === 'object') {
        const record = value as Record<string, unknown>
        const keys = Object.keys(record)
            .filter((key) => record[key] !== undefined)
            .sort()
        return `{${keys
            .map(
                (key) => `${JSON.stringify(key)}:${canonicalValue(record[key])}`
            )
            .join(',')}}`
    }
    return 'null'
}

/** Stable JSON with sorted object keys, used only for local idempotency keys. */
export function canonicalJson(value: unknown): string {
    return canonicalValue(value)
}

function hash32(input: string, seed: number): number {
    let hash = seed >>> 0
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return hash >>> 0
}

/**
 * Deterministic idempotency key for one logical action: same kind and canonical
 * payload give the same key across retries, reloads and enqueue attempts.
 */
export function outboxIdempotencyKey(kind: string, payload: unknown): string {
    const canonical = `${kind}:${canonicalJson(payload)}`
    const first = hash32(canonical, 0x811c9dc5).toString(16).padStart(8, '0')
    const second = hash32(canonical, 0x9e3779b9).toString(16).padStart(8, '0')
    return `idem_${first}${second}`
}

export interface EnqueueOutboxInput<K extends string = string> {
    readonly kind: K
    readonly payload: K extends QueueableOutboxKind
        ? OutboxPayloadByKind[K]
        : unknown
    readonly now?: number
    readonly ttlMs?: number
    readonly idempotencyKey?: string
}

export type EnqueueOutboxResult =
    | {
          readonly ok: true
          readonly item: OutboxItem
          readonly items: readonly OutboxItem[]
          readonly duplicate: boolean
      }
    | OutboxRefusal

const ACTIVE_STATUSES: ReadonlySet<OutboxStatus> = new Set([
    'queued',
    'retrying',
    'inflight',
])

export function isActiveOutboxStatus(status: OutboxStatus): boolean {
    return ACTIVE_STATUSES.has(status)
}

const TERMINAL_STATUSES: ReadonlySet<OutboxStatus> = new Set([
    'succeeded',
    'expired',
    'conflict',
    'failed',
])

const DEDUPE_STATUSES: ReadonlySet<OutboxStatus> = new Set([
    'queued',
    'inflight',
    'retrying',
    'succeeded',
])

export function expireOutbox(
    items: readonly OutboxItem[],
    now: number = Date.now()
): readonly OutboxItem[] {
    let changed = false
    const next = items.map((item) => {
        if (!isActiveOutboxStatus(item.status)) return item
        const expiresAt = Date.parse(item.expiresAt)
        if (Number.isNaN(expiresAt) || expiresAt > now) return item
        changed = true
        return {
            ...item,
            status: 'expired',
            lastError: OUTBOX_EXPIRED_MESSAGE,
        } as OutboxItem
    })
    return changed ? next : items
}

function makeRoom(
    items: readonly OutboxItem[],
    maxItems: number
): readonly OutboxItem[] | null {
    if (items.length <= maxItems) return items
    const next = [...items]
    while (next.length > maxItems) {
        let dropIndex = -1
        let dropCreatedAt = Number.POSITIVE_INFINITY
        for (let index = 0; index < next.length; index += 1) {
            const candidate = next[index]
            if (candidate === undefined) continue
            if (!TERMINAL_STATUSES.has(candidate.status)) continue
            const createdAt = Date.parse(candidate.createdAt)
            const comparable = Number.isNaN(createdAt)
                ? Number.POSITIVE_INFINITY
                : createdAt
            if (dropIndex === -1 || comparable < dropCreatedAt) {
                dropIndex = index
                dropCreatedAt = comparable
            }
        }
        if (dropIndex === -1) return null
        next.splice(dropIndex, 1)
    }
    return next
}

function nextOutboxId(
    items: readonly OutboxItem[],
    idempotencyKey: string,
    now: number
): string {
    const existing = new Set(items.map((item) => item.id))
    const base = `ob_${idempotencyKey.slice(5, 13)}_${now.toString(36)}`
    if (!existing.has(base)) return base
    let suffix = 1
    while (existing.has(`${base}_${suffix.toString(36)}`)) suffix += 1
    return `${base}_${suffix.toString(36)}`
}

/**
 * Queue one safe action. Unknown kinds, online-only kinds, invalid payloads and
 * a full queue of active items return a typed refusal and leave `items` alone.
 */
export function enqueueOutbox<K extends string>(
    items: readonly OutboxItem[],
    input: EnqueueOutboxInput<K>
): EnqueueOutboxResult {
    const kindRefusal = checkQueueableKind(input.kind)
    if (kindRefusal !== null) return kindRefusal
    const kind = input.kind as QueueableOutboxKind
    const payload = validateOutboxPayload(kind, input.payload)
    if (payload === null) return refusal('offline_action_invalid', input.kind)
    const now = input.now ?? Date.now()
    if (!Number.isFinite(now)) {
        return refusal('offline_action_invalid', input.kind)
    }
    const ttlMs = input.ttlMs ?? OUTBOX_DEFAULT_TTL_MS[kind]
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
        return refusal('offline_action_invalid', input.kind)
    }
    const idempotencyKey =
        input.idempotencyKey === undefined
            ? outboxIdempotencyKey(kind, payload)
            : input.idempotencyKey.trim()
    if (idempotencyKey === '' || idempotencyKey.length > 200) {
        return refusal('offline_action_invalid', input.kind)
    }
    const working = expireOutbox(items, now)
    const duplicate = working.find(
        (item) =>
            item.idempotencyKey === idempotencyKey &&
            DEDUPE_STATUSES.has(item.status)
    )
    if (duplicate !== undefined) {
        return { ok: true, item: duplicate, items: working, duplicate: true }
    }
    const room = makeRoom(working, OUTBOX_MAX_ITEMS - 1)
    if (room === null) return refusal('outbox_full', input.kind)
    const id = nextOutboxId(room, idempotencyKey, now)
    const base: OutboxItemBase<QueueableOutboxKind, QueueableOutboxPayload> = {
        id,
        kind,
        payload,
        idempotencyKey,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + ttlMs).toISOString(),
        attempts: 0,
        status: 'queued',
        lastError: null,
    }
    const item = base as unknown as OutboxItem
    return {
        ok: true,
        item,
        items: [...room, item],
        duplicate: false,
    }
}

export function retryOutboxItem(
    items: readonly OutboxItem[],
    id: string,
    now: number = Date.now()
): readonly OutboxItem[] {
    const index = items.findIndex((item) => item.id === id)
    if (index === -1) return items
    const item = items[index]
    if (item === undefined) return items
    if (item.status !== 'failed' && item.status !== 'conflict') return items
    const expiresAt = Date.parse(item.expiresAt)
    const next = [...items]
    if (Number.isNaN(expiresAt) || expiresAt <= now) {
        next[index] = {
            ...item,
            status: 'expired',
            lastError: OUTBOX_EXPIRED_MESSAGE,
        } as OutboxItem
        return next
    }
    next[index] = {
        ...item,
        status: 'queued',
        attempts: 0,
        lastError: null,
    } as OutboxItem
    return next
}

export function removeOutboxItem(
    items: readonly OutboxItem[],
    id: string
): readonly OutboxItem[] {
    const next = items.filter((item) => item.id !== id)
    return next.length === items.length ? items : next
}

export function clearSucceededOutbox(
    items: readonly OutboxItem[]
): readonly OutboxItem[] {
    const next = items.filter((item) => item.status !== 'succeeded')
    return next.length === items.length ? items : next
}

export type OutboxRevalidateResult =
    { readonly ok: true } | { readonly ok: false; readonly reason: string }

export interface OutboxReplayHandlers {
    readonly revalidate: (item: OutboxItem) => Promise<OutboxRevalidateResult>
    readonly execute: (item: OutboxItem) => Promise<void>
}

export interface ReplayOutboxOptions extends OutboxReplayHandlers {
    readonly online: boolean
    readonly now?: () => number
    readonly onChange?: (items: readonly OutboxItem[]) => void
}

export interface ReplayOutcome {
    readonly id: string
    readonly kind: OutboxItem['kind']
    readonly status: OutboxStatus
    readonly reason: string | null
}

export interface ReplayOutboxResult {
    readonly items: readonly OutboxItem[]
    readonly outcomes: readonly ReplayOutcome[]
}

export function replayFailureMessage(error: unknown): string {
    if (offlineRefusalFromError(error)) return OFFLINE_READ_ONLY_MESSAGE
    if (error instanceof Error && error.message.trim() !== '') {
        return error.message
    }
    if (typeof error === 'string' && error.trim() !== '') return error
    return 'The replay failed before the server answered.'
}

/** Bounded exponential backoff, in milliseconds, for automatic retries. */
export function retryDelayMs(attempts: number): number {
    const safeAttempts = Number.isFinite(attempts)
        ? Math.max(1, Math.floor(attempts))
        : 1
    const exponent = Math.min(10, safeAttempts - 1)
    return Math.min(
        OUTBOX_BACKOFF_MAX_MS,
        OUTBOX_BACKOFF_BASE_MS * 2 ** exponent
    )
}

/**
 * Replay queued/retrying items while online. Each item goes
 * `inflight` → `revalidate` → (`conflict` | `execute` → `succeeded`), or
 * `retrying`/`failed` with bounded attempts. When offline, expiry is applied
 * and nothing is sent.
 */
export async function replayOutbox(
    items: readonly OutboxItem[],
    options: ReplayOutboxOptions
): Promise<ReplayOutboxResult> {
    const clock = options.now ?? Date.now
    const initial = expireOutbox(items, clock())
    let current: readonly OutboxItem[] = initial
    const outcomes: ReplayOutcome[] = []
    const apply = (next: readonly OutboxItem[]): void => {
        if (next === current) return
        current = next
        options.onChange?.(current)
    }
    if (initial !== items) {
        options.onChange?.(initial)
    }
    if (!options.online) {
        return { items: current, outcomes }
    }
    const ids = current
        .filter(
            (item) => item.status === 'queued' || item.status === 'retrying'
        )
        .map((item) => item.id)
    for (const id of ids) {
        const item = current.find((candidate) => candidate.id === id)
        if (
            item === undefined ||
            (item.status !== 'queued' && item.status !== 'retrying')
        ) {
            continue
        }
        const expiresAt = Date.parse(item.expiresAt)
        if (Number.isNaN(expiresAt) || expiresAt <= clock()) {
            apply(
                current.map((candidate) =>
                    candidate.id === id
                        ? ({
                              ...candidate,
                              status: 'expired',
                              lastError: OUTBOX_EXPIRED_MESSAGE,
                          } as OutboxItem)
                        : candidate
                )
            )
            outcomes.push({
                id,
                kind: item.kind,
                status: 'expired',
                reason: OUTBOX_EXPIRED_MESSAGE,
            })
            continue
        }
        if (item.attempts >= OUTBOX_MAX_ATTEMPTS) {
            const message = `Stopped after ${String(OUTBOX_MAX_ATTEMPTS)} attempts; check the target, then retry manually.`
            apply(
                current.map((candidate) =>
                    candidate.id === id
                        ? ({
                              ...candidate,
                              status: 'failed',
                              lastError: message,
                          } as OutboxItem)
                        : candidate
                )
            )
            outcomes.push({
                id,
                kind: item.kind,
                status: 'failed',
                reason: message,
            })
            continue
        }
        const attempts = item.attempts + 1
        const inflight = {
            ...item,
            status: 'inflight',
            attempts,
            lastError: null,
        } as OutboxItem
        apply(
            current.map((candidate) =>
                candidate.id === id ? inflight : candidate
            )
        )
        const fail = (error: unknown): void => {
            const message = replayFailureMessage(error)
            const status: OutboxStatus =
                attempts >= OUTBOX_MAX_ATTEMPTS ? 'failed' : 'retrying'
            const failed = {
                ...inflight,
                status,
                lastError: message,
            } as OutboxItem
            apply(
                current.map((candidate) =>
                    candidate.id === id ? failed : candidate
                )
            )
            outcomes.push({
                id,
                kind: item.kind,
                status,
                reason: message,
            })
        }
        let revalidation: OutboxRevalidateResult
        try {
            revalidation = await options.revalidate(inflight)
        } catch (error) {
            fail(error)
            continue
        }
        if (!revalidation.ok) {
            const reason =
                revalidation.reason.trim() === ''
                    ? 'The target changed while this action was queued.'
                    : revalidation.reason
            const conflict = {
                ...inflight,
                status: 'conflict',
                lastError: reason,
            } as OutboxItem
            apply(
                current.map((candidate) =>
                    candidate.id === id ? conflict : candidate
                )
            )
            outcomes.push({
                id,
                kind: item.kind,
                status: 'conflict',
                reason,
            })
            continue
        }
        if (Date.parse(inflight.expiresAt) <= clock()) {
            const expired = {
                ...inflight,
                status: 'expired',
                lastError: OUTBOX_EXPIRED_MESSAGE,
            } as OutboxItem
            apply(
                current.map((candidate) =>
                    candidate.id === id ? expired : candidate
                )
            )
            outcomes.push({
                id,
                kind: item.kind,
                status: 'expired',
                reason: OUTBOX_EXPIRED_MESSAGE,
            })
            continue
        }
        try {
            await options.execute(inflight)
        } catch (error) {
            fail(error)
            continue
        }
        const succeeded = {
            ...inflight,
            status: 'succeeded',
            lastError: null,
        } as OutboxItem
        apply(
            current.map((candidate) =>
                candidate.id === id ? succeeded : candidate
            )
        )
        outcomes.push({
            id,
            kind: item.kind,
            status: 'succeeded',
            reason: null,
        })
    }
    return { items: current, outcomes }
}

// ── Persistence ──────────────────────────────────────────────────────────────

export interface OutboxStorage {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem(key: string): void
}

/** The browser's localStorage, or `null` on the server or when access throws. */
export function outboxStorage(): OutboxStorage | null {
    if (typeof window === 'undefined') return null
    try {
        return window.localStorage
    } catch {
        return null
    }
}

export function serializeOutbox(items: readonly OutboxItem[]): string {
    return JSON.stringify({
        version: OUTBOX_STORAGE_VERSION,
        items: items.slice(0, OUTBOX_MAX_ITEMS),
    })
}

function parseStoredItem(value: unknown): OutboxItem | null {
    if (!isRecord(value)) return null
    if (!isBoundedString(value.id, 200)) return null
    if (typeof value.kind !== 'string' || !isQueueableKind(value.kind)) {
        return null
    }
    if (!isBoundedString(value.idempotencyKey, 200)) return null
    if (
        typeof value.createdAt !== 'string' ||
        Number.isNaN(Date.parse(value.createdAt))
    ) {
        return null
    }
    if (
        typeof value.expiresAt !== 'string' ||
        Number.isNaN(Date.parse(value.expiresAt))
    ) {
        return null
    }
    if (
        typeof value.attempts !== 'number' ||
        !Number.isInteger(value.attempts) ||
        value.attempts < 0
    ) {
        return null
    }
    if (
        typeof value.status !== 'string' ||
        !(OUTBOX_STATUSES as readonly string[]).includes(value.status)
    ) {
        return null
    }
    if (value.lastError !== null && typeof value.lastError !== 'string') {
        return null
    }
    const payload = validateOutboxPayload(value.kind, value.payload)
    if (payload === null) return null
    const storedStatus = value.status as OutboxStatus
    const status: OutboxStatus =
        storedStatus === 'inflight' ? 'retrying' : storedStatus
    return {
        id: value.id,
        kind: value.kind,
        payload,
        idempotencyKey: value.idempotencyKey,
        createdAt: value.createdAt,
        expiresAt: value.expiresAt,
        attempts: value.attempts,
        status,
        lastError: value.lastError,
    } as unknown as OutboxItem
}

export interface ParsedOutbox {
    readonly items: readonly OutboxItem[]
    readonly dropped: number
}

/** Validate a stored envelope, dropping malformed or unknown entries safely. */
export function parseOutbox(raw: string | null): ParsedOutbox {
    if (raw === null) return { items: [], dropped: 0 }
    let decoded: unknown
    try {
        decoded = JSON.parse(raw)
    } catch {
        return { items: [], dropped: 1 }
    }
    if (!isRecord(decoded) || decoded.version !== OUTBOX_STORAGE_VERSION) {
        return { items: [], dropped: 1 }
    }
    if (!Array.isArray(decoded.items)) return { items: [], dropped: 1 }
    const items: OutboxItem[] = []
    const ids = new Set<string>()
    let dropped = 0
    for (const entry of decoded.items) {
        const item = parseStoredItem(entry)
        if (item === null || ids.has(item.id)) {
            dropped += 1
            continue
        }
        if (items.length >= OUTBOX_MAX_ITEMS) {
            dropped += 1
            continue
        }
        ids.add(item.id)
        items.push(item)
    }
    return { items, dropped }
}

export interface LoadOutboxResult extends ParsedOutbox {
    readonly readable: boolean
}

export function loadOutbox(storage: OutboxStorage | null): LoadOutboxResult {
    if (storage === null) {
        return { items: [], dropped: 0, readable: false }
    }
    let raw: string | null
    try {
        raw = storage.getItem(OUTBOX_STORAGE_KEY)
    } catch {
        return { items: [], dropped: 0, readable: false }
    }
    return { ...parseOutbox(raw), readable: true }
}

/** Whether the write reached storage; a quota/blocked failure is `false`, not a throw. */
export function saveOutbox(
    storage: OutboxStorage | null,
    items: readonly OutboxItem[]
): boolean {
    if (storage === null) return false
    try {
        if (items.length === 0) {
            storage.removeItem(OUTBOX_STORAGE_KEY)
        } else {
            storage.setItem(OUTBOX_STORAGE_KEY, serializeOutbox(items))
        }
        return true
    } catch {
        return false
    }
}
