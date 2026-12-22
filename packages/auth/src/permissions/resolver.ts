import { evaluateCondition } from '../authz'

import {
    evaluate,
    expandGrant,
    liveGrantsFor,
    type Grant,
    type GrantDecision,
} from './evaluate'

import type {
    Condition,
    Facts,
    Permission,
    PermissionViolation,
    Scope,
} from '../authz'
import type { PermissionCatalogue } from './permission-store'

/**
 * The grant resolver (`SEC-055`): one snapshot per subject, valid while the catalogue's epoch is what it was read at and
 * younger than the maximum staleness.
 *
 * Two failure modes are deliberate:
 *
 * - **No silent fallback.** A reader that throws becomes `AuthzUnavailableError`. An empty set would read as "no
 *   permissions", which is a denial, but it would also hide the outage and make the next retry look like a policy change.
 * - **A warm cache keeps deciding.** Identity being unreachable must not freeze the platform; it is the TTL that bounds
 *   how long stale policy may decide. Past the TTL, the read is attempted, and its failure refuses (503), never allows.
 *
 * The pure class is usable without Effect. The Effect service that wires it to identity's tables lives in the identity
 * service; the web never loads either.
 */
export interface PermissionSnapshot {
    readonly epoch: number
    readonly roles: PermissionCatalogue['roles']
    readonly grants: readonly Grant[]
    /** Fail-closed refusals from the snapshot read (e.g. `node_selector_unresolved`). */
    readonly violations?: readonly PermissionViolation[]
}

/** Where one subject's grants and the role catalogue come from. */
export interface PermissionSnapshotReader {
    readonly read: (subjectId: string) => Promise<PermissionSnapshot>
}

export interface ResolverOptions {
    /** Maximum staleness in milliseconds while identity is unreachable (default 30 s). */
    readonly ttlMs?: number
    readonly now?: () => number
}

/** The authorization source could not answer: the caller refuses with 503, never with a decision. */
export class AuthzUnavailableError extends Error {
    readonly _tag = 'AuthzUnavailable'
    constructor(
        readonly reason: string,
        readonly cause?: unknown
    ) {
        super(reason)
        this.name = 'AuthzUnavailableError'
    }
}

export interface ResolutionRequest {
    readonly subjectId: string
    readonly scope: Scope
    /** The requested scope first, then its ancestors; the platform last. */
    readonly lineage: readonly Scope[]
    readonly facts?: Partial<
        Pick<Facts, 'ownerId' | 'environmentKind' | 'ip' | 'now'>
    >
    /** The credential's ceiling (`AUTH-056`); the resolved set is intersected with it. */
    readonly ceiling?: readonly string[]
    /** Skip the cache for `risk >= high` permissions and for a post-write read. */
    readonly fresh?: boolean
    /** A per-request memo, so one handler resolving several permissions reads the snapshot once per request. */
    readonly memo?: Map<string, readonly Permission[]>
}

interface CacheEntry {
    readonly snapshot: PermissionSnapshot
    readonly readAt: number
}

const DEFAULT_TTL_MS = 30_000

/** The catalogue as the decision reads it: role name → permissions. */
const rolesOf = (
    roles: PermissionCatalogue['roles']
): Readonly<Record<string, readonly string[]>> =>
    Object.fromEntries(roles.map((role) => [role.name, role.permissions]))

const scopeKey = (scope: Scope): string =>
    `${scope.kind}${scope.id === undefined ? '' : `:${scope.id}`}`

const conditionApplies = (
    condition: Condition | undefined,
    effect: 'allow' | 'deny',
    facts: Facts
): boolean => {
    if (condition === undefined) return true
    const verdict = evaluateCondition(condition, facts)
    if (verdict.ok) return true
    if (effect === 'allow') return false
    return verdict.refusal !== 'condition-not-met'
}

const requestKey = (request: ResolutionRequest): string =>
    [
        request.subjectId,
        scopeKey(request.scope),
        request.facts?.environmentKind ?? '',
        request.facts?.ownerId ?? '',
    ].join('\u0000')

export class PermissionResolver {
    private readonly cache = new Map<string, CacheEntry>()
    private readonly ttlMs: number
    private readonly now: () => number

    constructor(
        private readonly reader: PermissionSnapshotReader,
        options: ResolverOptions = {}
    ) {
        this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
        this.now = options.now ?? Date.now
    }

    /** The epoch the current snapshot was read at, for the decision log. `null` before the first read. */
    get epoch(): number | null {
        let newest: number | null = null
        for (const entry of this.cache.values()) {
            if (newest === null || entry.snapshot.epoch > newest) {
                newest = entry.snapshot.epoch
            }
        }
        return newest
    }

    /** Drop everything: the `NOTIFY authz_changed` handler and the post-write path call this. */
    invalidate(): void {
        this.cache.clear()
    }

    /** One permission's decision, through the same snapshot and the same cache. */
    async decide(
        request: ResolutionRequest & { readonly permission: Permission }
    ): Promise<GrantDecision> {
        const { snapshot, roles, facts } = await this.resolve(request)
        const decision = evaluate({
            actorId: request.subjectId,
            permission: request.permission,
            scope: request.scope,
            lineage: request.lineage,
            grants: snapshot.grants,
            roles,
            facts,
            ceiling: request.ceiling,
        })
        const violations = [
            ...(decision.violations ?? []),
            ...(snapshot.violations ?? []),
        ]
        return violations.length === 0 ? decision : { ...decision, violations }
    }

    /** Every permission the subject holds in this scope, after denies, conditions, expiry and the ceiling. */
    async capabilities(
        request: ResolutionRequest
    ): Promise<readonly Permission[]> {
        const key = requestKey(request)
        const memo = request.memo?.get(key)
        if (memo !== undefined) return memo

        const { snapshot, roles, facts } = await this.resolve(request)
        const allowed = new Set<string>()
        const denied = new Set<string>()

        for (const grant of liveGrantsFor(
            snapshot.grants,
            request.subjectId,
            request.lineage,
            facts.now
        )) {
            if (!conditionApplies(grant.condition, grant.effect, facts))
                continue
            const target = grant.effect === 'deny' ? denied : allowed
            for (const permission of expandGrant(grant, roles)) {
                target.add(permission)
            }
        }

        const ceiling = request.ceiling
        const resolved = [...allowed].filter(
            (permission) =>
                !denied.has(permission) &&
                (ceiling === undefined || ceiling.includes(permission))
        ) as readonly Permission[]

        request.memo?.set(key, resolved)
        return resolved
    }

    private async resolve(request: ResolutionRequest): Promise<{
        snapshot: PermissionSnapshot
        roles: Readonly<Record<string, readonly string[]>>
        facts: Facts
    }> {
        const snapshot = await this.snapshotFor(request)
        return {
            snapshot,
            roles: rolesOf(snapshot.roles),
            facts: {
                actorId: request.subjectId,
                ownerId: request.facts?.ownerId ?? null,
                environmentKind: request.facts?.environmentKind ?? null,
                ...(request.facts?.ip === undefined
                    ? {}
                    : { ip: request.facts.ip }),
                now: request.facts?.now ?? this.now(),
            },
        }
    }

    private async snapshotFor(
        request: ResolutionRequest
    ): Promise<PermissionSnapshot> {
        const cached = this.cache.get(request.subjectId)
        const at = this.now()
        if (
            request.fresh !== true &&
            cached !== undefined &&
            at - cached.readAt <= this.ttlMs
        ) {
            return cached.snapshot
        }

        let snapshot: PermissionSnapshot
        try {
            snapshot = await this.reader.read(request.subjectId)
        } catch (cause) {
            // Fail closed. The previous entry is deliberately NOT served: it is past the maximum staleness the operator
            // configured, and a stale allow is the one answer this path must never give.
            throw new AuthzUnavailableError(
                'the authorization snapshot could not be read',
                cause
            )
        }

        this.cache.set(request.subjectId, { snapshot, readAt: at })
        return snapshot
    }
}
