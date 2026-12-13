import { createHash } from 'node:crypto'

import type { Actor, PrincipalKind, Scope } from '@deployer/auth/authz'

import type { DecisionEvent } from '../../authz'
import type { AccessMode } from '../access-mode/access-mode'

/**
 * The bounded, redacted access-decision log (`AUTHZ-030`, Phase D).
 *
 * A decision log is an operational and forensic artefact, so two properties are non-negotiable:
 *
 * 1. **Bounded.** A ring buffer of {@link DEFAULT_DECISION_LOG_CAPACITY} entries by default. A process that serves a
 *    million requests must not grow a million objects; the buffer is a sample of the recent past, and an app that needs
 *    history installs a {@link DecisionSink} and persists it.
 * 2. **Redacted.** No raw PII reaches the buffer: an actor id becomes a stable short hash (so entries for the same caller
 *    still correlate, but the id cannot be reversed or joined with a user table), a reason is scrubbed of emails, bearer
 *    credentials, long hex and base64 blobs, and a scope id that is a UUID is truncated.
 *
 * Logging can NEVER break a request: every write is a plain function call, the sink is wrapped in a `try`, and a sink
 * that throws is ignored. A missing log line is a degraded observability path, never a failed request.
 *
 * The buffer is the SAMPLE, not the archive: it keeps the most recent entries and drops the oldest, and an app that wants
 * per-risk sampling (`SEC-083`: every `reveal`/`admin`, a fraction of reads) applies that policy in its sink, where the
 * decision is already structured and the write is durable.
 */

/** How many entries the process keeps when nothing says otherwise. */
export const DEFAULT_DECISION_LOG_CAPACITY = 500

/** One decided request, as the log keeps it. Everything here is already redacted. */
export type AccessDecisionEntry = {
    /** ISO timestamp of the decision. */
    readonly at: string
    readonly mode: AccessMode
    /** Whether the decision was ENFORCED (`enforce`) or only recorded (`shadow`). Never true in shadow. */
    readonly enforced: boolean
    readonly actor: {
        /** `sha256(id)` truncated, prefixed by the principal kind (`u_…` for a user). Stable, not reversible. */
        readonly id: string
        readonly role: string
        readonly kind: PrincipalKind
    }
    /** The permission checked, or `access:<kind>` for a declaration that has no catalog permission. */
    readonly permission: string
    /** The text before the first `:` (`service` for `service:deploy`), for grouping a report by area. */
    readonly resource: string
    /** The text after the first `:` (`deploy`), or `''` when the permission has no action. */
    readonly action: string
    readonly scope: { readonly kind: string; readonly id?: string }
    readonly decision: 'allow' | 'deny'
    readonly reason: string
    /** The status the gate would have answered with. `403` is what a shadow-mode would-deny records. */
    readonly wouldStatus: 200 | 403
    readonly wouldCode: 'OK' | 'FORBIDDEN'
    /** The procedure declared no access middleware: the decision is a misconfiguration, not a missing grant. */
    readonly undeclared: boolean
    /** The request's correlation id, when the host provides one. */
    readonly correlationId?: string
}

/** What a call site knows about a decision, before redaction. */
export type AccessDecisionDraft = {
    readonly actor: Actor | null
    /** A catalog permission, or `access:<kind>` for a declaration (`accessPublic`, `accessSelf`, …). */
    readonly permission: string
    readonly scope: Scope
    readonly allowed: boolean
    readonly reason: string
    /**
     * The rollout mode the decision ran under. Required: an entry that guesses its mode is worse than no entry, and every
     * call site knows it — the enforcement paths read the policy, a declaration middleware reads the last mode the gate ran
     * under.
     */
    readonly mode: AccessMode
    readonly undeclared?: boolean
    readonly correlationId?: string
    /** For a spec and for a replayed event; defaults to now. */
    readonly at?: Date
}

/**
 * The narrow port an app implements to PERSIST decisions (a table, a stream, an exporter).
 *
 * The package owns no database: it emits the same entries it keeps and the host decides where they go. A sink is called
 * synchronously after an entry is buffered and its exception is swallowed.
 */
export type DecisionSink = (entry: AccessDecisionEntry) => void

const PREFIX: Readonly<Record<PrincipalKind, string>> = {
    user: 'u_',
    service_account: 'sa_',
    agent: 'a_',
    service: 's_',
    mesh_member: 'm_',
    webhook: 'w_',
    system: 'y_',
    setup_claim: 'c_',
    anonymous: 'n_',
}

/** A short, stable, non-reversible handle for an id. Same id, same handle; the id cannot be recovered from it. */
function handleOf(id: string): string {
    return createHash('sha256').update(id).digest('hex').slice(0, 12)
}

/**
 * The principal kind an `Actor` stands for.
 *
 * `Actor` is `{ id, role }` and deliberately carries no kind; the two roles that are not people say so. Everything else is
 * a user, which is the answer that never widens what the log claims to know.
 */
export function actorKindOf(actor: Actor | null): PrincipalKind {
    if (actor === null) return 'anonymous'
    if (actor.role === 'system') return 'system'
    if (actor.role === 'anonymous') return 'anonymous'
    return 'user'
}

/** `u_` + `sha256(id).slice(0, 12)`: a stable short hash, prefixed by the principal kind. */
export function redactActorId(
    id: string,
    kind: PrincipalKind = 'user'
): string {
    return `${PREFIX[kind]}${handleOf(id)}`
}

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
const CREDENTIAL = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/gi
const LONG_HEX = /\b[0-9a-f]{16,}\b/gi
const BASE64_LIKE = /[A-Za-z0-9+/]{24,}={0,2}/g
const MAX_REASON = 240

/**
 * A reason, scrubbed of anything that looks like a credential or an address, and capped.
 *
 * A reason is written by the decision code and can quote the request ("no grant for the owner of jane@example.com"); the
 * log outlives the request, so the quote does not. Order matters: hex before base64, because a long hex string is also
 * valid base64 text and `[hex]` is the more precise label.
 */
export function redactReason(reason: string): string {
    const scrubbed = reason
        .replace(EMAIL, '[email]')
        .replace(CREDENTIAL, '$1 [redacted]')
        .replace(LONG_HEX, '[hex]')
        .replace(BASE64_LIKE, '[token]')
    return scrubbed.length <= MAX_REASON
        ? scrubbed
        : `${scrubbed.slice(0, MAX_REASON - 1)}…`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A scope id the log may keep: a UUID keeps its first 8 characters (enough to correlate, not the whole row id), an id that
 * is an address or an opaque blob is hashed, and a short slug stays — it is the resource's public name, not a person.
 */
export function redactScopeId(id: string): string {
    if (UUID.test(id)) return id.slice(0, 8)
    if (id.includes('@') || id.length > 64) return `id_${handleOf(id)}`
    return id
}

/** A scope with its id redacted. */
export function redactScope(scope: Scope): {
    readonly kind: string
    readonly id?: string
} {
    return scope.id === undefined
        ? { kind: scope.kind }
        : { kind: scope.kind, id: redactScopeId(scope.id) }
}

/** `service:deploy` → `{ resource: 'service', action: 'deploy' }`. A permission without an action is all resource. */
function splitPermission(permission: string): {
    readonly resource: string
    readonly action: string
} {
    const colon = permission.indexOf(':')
    return colon === -1
        ? { resource: permission, action: '' }
        : {
              resource: permission.slice(0, colon),
              action: permission.slice(colon + 1),
          }
}

let capacity = DEFAULT_DECISION_LOG_CAPACITY
let entries: AccessDecisionEntry[] = []
let sink: DecisionSink | null = null

function normalizeCapacity(value: number): number {
    return Number.isFinite(value) && value >= 1
        ? Math.floor(value)
        : DEFAULT_DECISION_LOG_CAPACITY
}

/** A draft → the entry that is kept. Redaction happens exactly here, so nothing un-redacted is ever buffered. */
function entryOf(draft: AccessDecisionDraft): AccessDecisionEntry {
    const mode = draft.mode
    const kind = actorKindOf(draft.actor)
    const { resource, action } = splitPermission(draft.permission)
    // `toISOString` throws on an invalid `Date`; a caller-supplied clock is not worth a failed request.
    const at =
        draft.at !== undefined && !Number.isNaN(draft.at.getTime())
            ? draft.at
            : new Date()
    return {
        at: at.toISOString(),
        mode,
        // A shadow decision is recorded, never enforced; an enforce decision is enforced even when it allows (the gate
        // ran and let the call through).
        enforced: mode === 'enforce',
        actor: {
            id: redactActorId(draft.actor?.id ?? 'anonymous', kind),
            role: draft.actor?.role ?? 'anonymous',
            kind,
        },
        permission: draft.permission,
        resource,
        action,
        scope: redactScope(draft.scope),
        decision: draft.allowed ? 'allow' : 'deny',
        reason: redactReason(draft.reason),
        wouldStatus: draft.allowed ? 200 : 403,
        wouldCode: draft.allowed ? 'OK' : 'FORBIDDEN',
        undeclared: draft.undeclared ?? false,
        ...(draft.correlationId === undefined
            ? {}
            : { correlationId: draft.correlationId }),
    }
}

/**
 * Record one decision.
 *
 * The buffer keeps the most recent {@link accessDecisionLogCapacity} entries and drops the oldest, so the cost of a
 * process is fixed. A sink sees the same entry; its exception is swallowed, because a logger that can fail a request is
 * a new outage mode.
 */
export function recordAccessDecision(
    draft: AccessDecisionDraft
): AccessDecisionEntry {
    const entry = entryOf(draft)
    entries.push(entry)
    if (entries.length > capacity) entries.splice(0, entries.length - capacity)
    if (sink !== null) {
        try {
            sink(entry)
        } catch {
            // A sink is an observability integration: it may be slow, misconfigured or gone. A request must not notice.
        }
    }
    return entry
}

/**
 * Record a `DecisionEvent` (the oRPC gate's `onDecision` hook), so both decision paths land in one log.
 *
 * `off` decides nothing, so it records nothing and returns `null`.
 */
export function recordDecisionEvent(
    event: DecisionEvent,
    correlationId?: string
): AccessDecisionEntry | null {
    if (event.mode === 'off') return null
    return recordAccessDecision({
        actor: event.actor,
        permission: event.decision.permission,
        scope: event.decision.scope,
        allowed: event.decision.allowed,
        reason: event.decision.reason,
        mode: event.mode === 'enforce' ? 'enforce' : 'shadow',
        undeclared: event.undeclared,
        ...(correlationId === undefined ? {} : { correlationId }),
    })
}

/**
 * The most recent `limit` entries, oldest first.
 *
 * Oldest-first is the timeline an operator reads; `limit` keeps the newest end of it, so a report of the last 20 decisions
 * ends with the request that prompted it.
 */
export function accessDecisionLog(
    limit: number = capacity
): readonly AccessDecisionEntry[] {
    if (limit <= 0) return []
    const count = Math.min(limit, entries.length)
    return entries.slice(entries.length - count)
}

/** How many entries the buffer holds right now (never more than its capacity). */
export function accessDecisionLogSize(): number {
    return entries.length
}

/** The configured bound. */
export function accessDecisionLogCapacity(): number {
    return capacity
}

/** Empty the buffer, optionally with a different bound; used by a spec and by a process that has just exported it. */
export function clearAccessDecisionLog(
    nextCapacity: number = DEFAULT_DECISION_LOG_CAPACITY
): void {
    capacity = normalizeCapacity(nextCapacity)
    entries = []
}

/** Install (or remove) the persistence port. The package provides none: where decisions are written is the app's policy. */
export function setDecisionLogSink(next: DecisionSink | null): void {
    sink = next
}
