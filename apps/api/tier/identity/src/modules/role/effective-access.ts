import {
    PERMISSIONS,
    capabilitiesOfRole,
    groupRoleToProjectRole,
    isGroupRole,
    isPermissionAllowedAtScope,
    type Permission,
    type RoleScope,
} from '@deployer/auth/authz'

/**
 * The pure half of `explain` / `simulate` (`AUTHZ-031`, `AUTHZ-043`).
 *
 * One evaluator, no I/O: the service supplies the live grants and the request facts,
 * this module decides each permission. Keeping it pure is what lets the specs prove
 * deny-first, expiry and the "never allow an unevaluatable condition" rule without a
 * database, and it keeps the same answer for the drawer and the simulation preview.
 */

export type GrantConditionKind =
    | 'owner'
    | 'environment'
    | 'time'
    | 'ip'
    | 'cidr'
    | 'ip-range'
    | 'weekday'
    | 'unknown'

/** A persisted condition kind; `unknown` is the fail-closed wrapper for raw rows. */
export type TypedGrantConditionKind = Exclude<GrantConditionKind, 'unknown'>

/**
 * Condition parameter shapes (`AUTHZ-053`):
 * - `owner`: `{ ownerId: string }`
 * - `environment`: `{ kind: string }`
 * - `time`: `{ notBefore?: ISO string, notAfter?: ISO string }`
 * - `ip`: `{ ip: string }`
 * - `cidr`: `{ cidr: string }` — canonical IPv4/IPv6 network + prefix (host bits zero)
 * - `ip-range`: `{ from: string, to: string }` — same-family inclusive IPv4/IPv6 range
 * - `weekday`: `{ days: number[] }` — non-empty unique 0..6, UTC, 0=Sunday
 *
 * Malformed parameters never match: they answer `unknown-condition`.
 */

type ParsedAddress = {
    readonly family: 4 | 6
    readonly value: bigint
}

function parseIpv4(value: string): bigint | null {
    const parts = value.split('.')
    if (parts.length !== 4) return null
    let result = 0n
    for (const part of parts) {
        if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null
        const octet = Number(part)
        if (octet > 255) return null
        result = (result << 8n) | BigInt(octet)
    }
    return result
}

function parseIpv6(value: string): bigint | null {
    if (value.length === 0 || !/^[0-9a-fA-F:.]+$/.test(value)) return null
    const compression = value.indexOf('::')
    if (compression !== value.lastIndexOf('::')) return null

    const parseGroups = (
        part: string,
        allowIpv4Tail: boolean
    ): number[] | null => {
        if (part.length === 0) return []
        const pieces = part.split(':')
        const groups: number[] = []
        for (const [index, piece] of pieces.entries()) {
            if (piece.includes('.')) {
                if (!allowIpv4Tail || index !== pieces.length - 1) return null
                const ipv4 = parseIpv4(piece)
                if (ipv4 === null) return null
                groups.push(
                    Number((ipv4 >> 16n) & 0xffffn),
                    Number(ipv4 & 0xffffn)
                )
                continue
            }
            if (!/^[0-9a-fA-F]{1,4}$/.test(piece)) return null
            groups.push(Number.parseInt(piece, 16))
        }
        return groups
    }

    let groups: number[]
    if (compression >= 0) {
        const head = parseGroups(value.slice(0, compression), false)
        const tail = parseGroups(value.slice(compression + 2), true)
        if (head === null || tail === null) return null
        if (head.length + tail.length >= 8) return null
        groups = [
            ...head,
            ...Array<number>(8 - head.length - tail.length).fill(0),
            ...tail,
        ]
    } else {
        const parsed = parseGroups(value, true)
        if (parsed?.length !== 8) return null
        groups = parsed
    }

    let result = 0n
    for (const group of groups) {
        result = (result << 16n) | BigInt(group)
    }
    return result
}

function parseAddress(value: string): ParsedAddress | null {
    if (value.includes(':')) {
        const parsed = parseIpv6(value)
        return parsed === null ? null : { family: 6, value: parsed }
    }
    const parsed = parseIpv4(value)
    return parsed === null ? null : { family: 4, value: parsed }
}

type ParsedCidr = ParsedAddress & { readonly mask: bigint }

function parseCidr(value: string): ParsedCidr | null {
    const slash = value.indexOf('/')
    if (
        slash <= 0 ||
        slash !== value.lastIndexOf('/') ||
        slash === value.length - 1
    )
        return null
    const address = parseAddress(value.slice(0, slash))
    if (address === null) return null
    const prefixPart = value.slice(slash + 1)
    if (!/^(0|[1-9]\d{0,2})$/.test(prefixPart)) return null
    const bits = address.family === 4 ? 32 : 128
    const prefix = Number(prefixPart)
    if (prefix > bits) return null
    const all = (1n << BigInt(bits)) - 1n
    const hostMask = prefix === bits ? 0n : (1n << BigInt(bits - prefix)) - 1n
    const mask = all ^ hostMask
    // "Canonical" network: host bits must be zero (10.0.0.1/8 is malformed).
    if ((address.value & hostMask) !== 0n) return null
    return { family: address.family, value: address.value, mask }
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function weekdayDays(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.length === 0) return null
    const days: number[] = []
    const seen = new Set<number>()
    for (const day of value) {
        if (
            typeof day !== 'number' ||
            !Number.isInteger(day) ||
            day < 0 ||
            day > 6 ||
            seen.has(day)
        )
            return null
        seen.add(day)
        days.push(day)
    }
    return days
}

/** Why a condition blocked a decision. Mirrors the contract enum. */
export type ConditionRefusal =
    'missing-request-fact' | 'unknown-condition' | 'condition-not-met'

export type GrantCondition = {
    readonly kind: GrantConditionKind
    readonly params: Readonly<Record<string, unknown>>
}

/** The facts an explain request has. `ip` / `environmentKind` are absent unless a caller supplies them. */
export type RequestFacts = {
    readonly subjectId: string
    readonly now: Date
    readonly environmentKind?: string
    readonly ip?: string
}

/** A grant as the evaluator sees it, already expanded through its role. */
export type EvaluatedGrant = {
    readonly id: string
    readonly roleId: string | null
    readonly source: 'built-in' | 'role' | 'direct' | 'group'
    readonly role: string | null
    /** The role's declared scope; null for a direct permission grant. */
    readonly roleScope: RoleScope | null
    readonly permissions: readonly string[]
    readonly scope: RoleScope
    readonly scopeId: string | null
    readonly effect: 'allow' | 'deny'
    readonly expiresAt: Date | null
    readonly notBefore: Date | null
    readonly condition: GrantCondition | null
    readonly inherited: boolean
}

export type PermissionDecision = {
    readonly permission: string
    readonly allowed: boolean
    readonly reason: string
    readonly grantId: string | null
    readonly expiresAt: string | null
    readonly conditions: string[]
    readonly conditionRefusal: ConditionRefusal | null
}

/** A short human sentence for a typed condition; the UI shows it beside the grant. */
export function conditionSummary(
    condition: GrantCondition | null
): string | null {
    if (condition === null) return null
    const { kind, params } = condition
    switch (kind) {
        case 'owner': {
            const ownerId =
                typeof params.ownerId === 'string' ? params.ownerId : null
            return ownerId === null
                ? 'owner condition (no ownerId)'
                : `only the owner (${ownerId})`
        }
        case 'environment': {
            const environmentKind =
                typeof params.kind === 'string' ? params.kind : null
            return environmentKind === null
                ? 'environment condition (no kind)'
                : `only ${environmentKind} environments`
        }
        case 'time': {
            const from =
                typeof params.notBefore === 'string'
                    ? params.notBefore
                    : undefined
            const until =
                typeof params.notAfter === 'string'
                    ? params.notAfter
                    : undefined
            if (from !== undefined && until !== undefined)
                return `only between ${from} and ${until}`
            if (from !== undefined) return `only from ${from}`
            if (until !== undefined) return `only until ${until}`
            return 'time condition (no window)'
        }
        case 'ip': {
            const ip = typeof params.ip === 'string' ? params.ip : null
            return ip === null ? 'ip condition (no ip)' : `only from ${ip}`
        }
        case 'cidr': {
            const cidr = typeof params.cidr === 'string' ? params.cidr : null
            if (cidr === null || parseCidr(cidr) === null)
                return 'cidr condition (invalid)'
            return `cidr ${cidr}`
        }
        case 'ip-range': {
            const from = typeof params.from === 'string' ? params.from : null
            const to = typeof params.to === 'string' ? params.to : null
            if (from === null || to === null)
                return 'ip-range condition (invalid)'
            const lower = parseAddress(from)
            const upper = parseAddress(to)
            if (lower === null) return 'ip-range condition (invalid)'
            if (upper === null) return 'ip-range condition (invalid)'
            if (lower.family !== upper.family || lower.value > upper.value)
                return 'ip-range condition (invalid)'
            return `ip-range ${from}–${to}`
        }
        case 'weekday': {
            const days = weekdayDays(params.days)
            if (days === null) return 'weekday condition (invalid)'
            return `weekday ${days
                .map((day) => WEEKDAY_NAMES[day] ?? String(day))
                .join(', ')}`
        }
        case 'unknown': {
            const rawKind =
                typeof params.rawKind === 'string' ? params.rawKind : 'unknown'
            return `unknown condition kind "${rawKind}" (refused, fail-closed)`
        }
    }
}

/**
 * Whether a condition's predicate holds.
 *
 * `environment`, `ip`, `cidr` and `ip-range` are REQUEST facts this preview may not
 * have: with no fact the answer is a typed refusal, never an optimistic `true`. Malformed
 * parameters answer `unknown-condition`; an invalid request ip never matches. An allow
 * whose condition cannot be evaluated must not become an allow.
 */
export function evaluateGrantCondition(
    condition: GrantCondition,
    facts: RequestFacts
):
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly refusal: ConditionRefusal
          readonly reason: string
      } {
    const { kind, params } = condition
    switch (kind) {
        case 'owner': {
            const ownerId =
                typeof params.ownerId === 'string' ? params.ownerId : null
            if (ownerId === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'owner condition has no ownerId',
                }
            return ownerId === facts.subjectId
                ? { ok: true }
                : {
                      ok: false,
                      refusal: 'condition-not-met',
                      reason: `owner is ${ownerId}, not the subject`,
                  }
        }
        case 'environment': {
            const expected =
                typeof params.kind === 'string' ? params.kind : null
            if (expected === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'environment condition has no kind',
                }
            if (facts.environmentKind === undefined)
                return {
                    ok: false,
                    refusal: 'missing-request-fact',
                    reason: 'condition requires request facts (environment)',
                }
            return facts.environmentKind === expected
                ? { ok: true }
                : {
                      ok: false,
                      refusal: 'condition-not-met',
                      reason: `environment is ${facts.environmentKind}, not ${expected}`,
                  }
        }
        case 'time': {
            const now = facts.now.getTime()
            const notBefore =
                typeof params.notBefore === 'string'
                    ? Date.parse(params.notBefore)
                    : null
            const notAfter =
                typeof params.notAfter === 'string'
                    ? Date.parse(params.notAfter)
                    : null
            if (
                (notBefore !== null && Number.isNaN(notBefore)) ||
                (notAfter !== null && Number.isNaN(notAfter))
            )
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'time condition has an invalid window',
                }
            if (notBefore !== null && now < notBefore)
                return {
                    ok: false,
                    refusal: 'condition-not-met',
                    reason: `time condition starts at ${new Date(notBefore).toISOString()}`,
                }
            if (notAfter !== null && now >= notAfter)
                return {
                    ok: false,
                    refusal: 'condition-not-met',
                    reason: `time condition ended at ${new Date(notAfter).toISOString()}`,
                }
            return { ok: true }
        }
        case 'ip': {
            if (facts.ip === undefined)
                return {
                    ok: false,
                    refusal: 'missing-request-fact',
                    reason: 'condition requires request facts (ip)',
                }
            const expected = typeof params.ip === 'string' ? params.ip : null
            if (expected === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'ip condition has no ip',
                }
            return facts.ip === expected
                ? { ok: true }
                : {
                      ok: false,
                      refusal: 'condition-not-met',
                      reason: `ip is ${facts.ip}, not ${expected}`,
                  }
        }
        case 'cidr': {
            if (facts.ip === undefined)
                return {
                    ok: false,
                    refusal: 'missing-request-fact',
                    reason: 'condition requires request facts (ip)',
                }
            if (typeof params.cidr !== 'string')
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'cidr condition has no cidr',
                }
            const network = parseCidr(params.cidr)
            if (network === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'cidr condition has an invalid cidr',
                }
            const actual = parseAddress(facts.ip)
            if (actual === null)
                return {
                    ok: false,
                    refusal: 'condition-not-met',
                    reason: `ip is ${facts.ip}, not a valid address`,
                }
            if (
                actual.family === network.family &&
                (actual.value & network.mask) === network.value
            )
                return { ok: true }
            return {
                ok: false,
                refusal: 'condition-not-met',
                reason: `ip is ${facts.ip}, not in ${params.cidr}`,
            }
        }
        case 'ip-range': {
            if (facts.ip === undefined)
                return {
                    ok: false,
                    refusal: 'missing-request-fact',
                    reason: 'condition requires request facts (ip)',
                }
            const fromRaw = typeof params.from === 'string' ? params.from : null
            const toRaw = typeof params.to === 'string' ? params.to : null
            if (fromRaw === null || toRaw === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'ip-range condition has no range',
                }
            const from = parseAddress(fromRaw)
            const to = parseAddress(toRaw)
            if (from === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'ip-range condition has an invalid range',
                }
            if (to === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'ip-range condition has an invalid range',
                }
            if (from.family !== to.family || from.value > to.value)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'ip-range condition has an invalid range',
                }
            const actual = parseAddress(facts.ip)
            if (actual === null)
                return {
                    ok: false,
                    refusal: 'condition-not-met',
                    reason: `ip is ${facts.ip}, not a valid address`,
                }
            if (
                actual.family === from.family &&
                actual.value >= from.value &&
                actual.value <= to.value
            )
                return { ok: true }
            return {
                ok: false,
                refusal: 'condition-not-met',
                reason: `ip is ${facts.ip}, not in ${fromRaw}–${toRaw}`,
            }
        }
        case 'weekday': {
            const days = weekdayDays(params.days)
            if (days === null)
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'weekday condition has invalid days',
                }
            const today = facts.now.getUTCDay()
            if (days.includes(today)) return { ok: true }
            return {
                ok: false,
                refusal: 'condition-not-met',
                reason: `weekday is ${WEEKDAY_NAMES[today] ?? String(today)}, not allowed`,
            }
        }
        case 'unknown': {
            const rawKind =
                typeof params.rawKind === 'string' ? params.rawKind : 'unknown'
            return {
                ok: false,
                refusal: 'unknown-condition',
                reason: `unknown condition kind "${rawKind}" (fail-closed)`,
            }
        }
    }
}

/** Every catalog permission the requested scope can hold. Bounds the decision list to the catalog. */
export function catalogPermissionsAtScope(scope: RoleScope): Permission[] {
    return (Object.keys(PERMISSIONS) as Permission[]).filter((permission) =>
        isPermissionAllowedAtScope(permission, scope)
    )
}

/** Whether a grant is declared at, above, or inside the requested scope. */
export function grantAppliesAt(
    grant: EvaluatedGrant,
    requested: { readonly scope: RoleScope; readonly scopeId: string | null }
): boolean {
    if (grant.scope === 'global') return true
    if (requested.scope === 'global') return false
    if (grant.scope !== requested.scope) return false
    return (
        grant.scopeId === null ||
        requested.scopeId === null ||
        grant.scopeId === requested.scopeId
    )
}

/**
 * The scope a grant's permissions are intersected with.
 *
 * A global request still applies a project role through its DECLARED scope, so a project
 * role's `user:delete` cannot become a platform capability merely because the question
 * was asked at the platform level.
 */
function intersectionScope(
    grant: EvaluatedGrant,
    requested: RoleScope
): RoleScope {
    if (requested !== 'global') return requested
    return grant.roleScope ?? grant.scope
}

function covers(
    grant: EvaluatedGrant,
    permission: string,
    requested: RoleScope
): boolean {
    if (!grant.permissions.includes(permission)) return false
    return isPermissionAllowedAtScope(
        permission,
        intersectionScope(grant, requested)
    )
}

function describeGrant(grant: EvaluatedGrant): string {
    if (grant.source === 'built-in') return `built-in role ${grant.role ?? ''}`
    if (grant.source === 'direct') return `direct grant ${grant.id}`
    if (grant.source === 'group')
        return `group ${grant.role ?? ''} (${grant.id})`
    return `role ${grant.role ?? ''} (${grant.id})`
}

function inactiveReason(grant: EvaluatedGrant, now: Date): string | null {
    if (grant.notBefore !== null && grant.notBefore.getTime() > now.getTime())
        return `grant not active until ${grant.notBefore.toISOString()}`
    if (grant.expiresAt !== null && grant.expiresAt.getTime() <= now.getTime())
        return `grant expired at ${grant.expiresAt.toISOString()}`
    return null
}

/**
 * Evaluate one permission through the grants that cover it.
 *
 * Deny-first: a live deny that applies wins over every allow. Expiry and `notBefore`
 * are honoured before a condition is looked at. An allow whose condition cannot be
 * evaluated is NOT an allow — the reason says which fact is missing.
 */
export function evaluatePermission(input: {
    readonly permission: string
    readonly grants: readonly EvaluatedGrant[]
    readonly requested: {
        readonly scope: RoleScope
        readonly scopeId: string | null
    }
    readonly facts: RequestFacts
}): PermissionDecision {
    const { permission, grants, requested, facts } = input
    const matching = grants.filter(
        (grant) =>
            grantAppliesAt(grant, requested) &&
            covers(grant, permission, requested.scope)
    )
    const conditions = [
        ...new Set(
            matching.flatMap((grant) => {
                const summary = conditionSummary(grant.condition)
                return summary === null ? [] : [summary]
            })
        ),
    ]

    if (matching.length === 0)
        return {
            permission,
            allowed: false,
            reason: `no grant covers ${permission} at ${requested.scope}`,
            grantId: null,
            expiresAt: null,
            conditions,
            conditionRefusal: null,
        }

    let denied: EvaluatedGrant | null = null
    let allowed: EvaluatedGrant | null = null
    let denialReason: string | null = null
    let denialRefusal: ConditionRefusal | null = null
    let allowBlockedReason: string | null = null
    let allowBlockedRefusal: ConditionRefusal | null = null
    let latestExpiry: string | null = null

    for (const grant of matching) {
        const inactive = inactiveReason(grant, facts.now)
        if (inactive !== null) {
            if (grant.effect === 'allow' && allowBlockedReason === null)
                allowBlockedReason = inactive
            if (grant.effect === 'deny' && denialReason === null)
                denialReason = inactive
            continue
        }
        const condition = grant.condition
        const verdict =
            condition === null
                ? ({ ok: true } as const)
                : evaluateGrantCondition(condition, facts)
        if (!verdict.ok) {
            if (grant.effect === 'allow' && allowBlockedReason === null) {
                allowBlockedReason = `condition not satisfied: ${verdict.reason}`
                allowBlockedRefusal = verdict.refusal
            }
            if (grant.effect === 'deny') {
                // A deny whose predicate cannot be evaluated stays a deny (fail closed).
                if (denied === null) {
                    denied = grant
                    denialReason = `denied by ${describeGrant(grant)} (condition could not be evaluated: ${verdict.reason})`
                    denialRefusal = verdict.refusal
                }
            }
            continue
        }
        if (grant.effect === 'deny') {
            if (denied === null) {
                denied = grant
                denialReason = `denied by ${describeGrant(grant)}`
            }
            continue
        }
        allowed ??= grant
        if (grant.expiresAt !== null) {
            const expiry = grant.expiresAt.toISOString()
            latestExpiry ??= expiry
            if (expiry < latestExpiry) latestExpiry = expiry
        }
    }

    if (denied !== null)
        return {
            permission,
            allowed: false,
            reason: denialReason ?? `denied by ${describeGrant(denied)}`,
            grantId: denied.id,
            expiresAt: denied.expiresAt?.toISOString() ?? null,
            conditions,
            conditionRefusal: denialRefusal,
        }

    if (allowed !== null)
        return {
            permission,
            allowed: true,
            reason: `allowed by ${describeGrant(allowed)}`,
            grantId: allowed.id,
            expiresAt: latestExpiry,
            conditions,
            conditionRefusal: null,
        }

    return {
        permission,
        allowed: false,
        reason:
            allowBlockedReason ??
            `no live allow covers ${permission} at ${requested.scope}`,
        grantId: null,
        expiresAt: null,
        conditions,
        conditionRefusal: allowBlockedRefusal,
    }
}

/** Why a piece of access cannot be attributed to a catalog permission. Mirrors the contract enum. */
export type UnattributedSource = 'group' | 'undeclared' | 'unresolved-role'

/** Access the platform can see but cannot honestly fold into catalog permissions. */
export type UnattributedEntry = {
    readonly source: UnattributedSource
    readonly detail: string
    /** Mutable to match the contract output array; freshly built per call. */
    readonly permissions: string[]
}

/**
 * One `group_grants` row as the explain read sees it, joined with the group's
 * name. Folding maps the group ladder role onto a project role and the catalog
 * capabilities that project role holds; grants that cannot be folded stay
 * residual and are reported in `unattributed`.
 */
export type GroupGrantRecord = {
    readonly grantId: string
    readonly groupId: string
    readonly groupName: string
    readonly role: string
    readonly subjectType: 'user' | 'role'
    readonly subjectId: string
    /** Why this grant stayed residual, when a folding pass examined it. */
    readonly unfoldedDetail?: string
}

function groupSubject(group: GroupGrantRecord): string {
    return group.subjectType === 'user'
        ? `user "${group.subjectId}"`
        : `role "${group.subjectId}"`
}

/**
 * Fold group grants whose group ladder role maps onto a project role, using the same
 * project-role capabilities the project gate reads. `eligibleGroupIds` is supplied by
 * the caller from the actual group tree: the requested group's ancestry, or the one
 * project root group. Grants outside that set (or with no ladder mapping) stay
 * residual; none are silently dropped.
 */
export function foldGroupGrants(input: {
    readonly groupGrants: readonly GroupGrantRecord[]
    readonly requested: {
        readonly scope: RoleScope
        readonly scopeId: string | null
    }
    readonly eligibleGroupIds: readonly string[]
}): {
    readonly grants: EvaluatedGrant[]
    readonly residual: GroupGrantRecord[]
    readonly foldedGroupGrantIds: ReadonlySet<string>
} {
    const { requested } = input
    const eligible = new Set(input.eligibleGroupIds)
    const foldableScope =
        requested.scope === 'group' ||
        requested.scope === 'project' ||
        requested.scope === 'environment'
    const grants: EvaluatedGrant[] = []
    const residual: GroupGrantRecord[] = []
    const foldedGroupGrantIds = new Set<string>()

    for (const group of input.groupGrants) {
        const subject = groupSubject(group)
        if (!foldableScope) {
            residual.push({
                ...group,
                unfoldedDetail: `group "${group.groupName}" grants ${group.role} to ${subject}; group grants are not folded at ${requested.scope} scope`,
            })
            continue
        }
        if (requested.scopeId === null || !eligible.has(group.groupId)) {
            residual.push({
                ...group,
                unfoldedDetail: `group "${group.groupName}" grants ${group.role} to ${subject} on a group outside the requested ${requested.scope} scope; not folded into this platform permission set`,
            })
            continue
        }
        if (!isGroupRole(group.role)) {
            residual.push({
                ...group,
                unfoldedDetail: `group "${group.groupName}" grants unknown role "${group.role}" to ${subject}; not a group-ladder role, so it is not folded into this platform permission set`,
            })
            continue
        }
        const permissions = capabilitiesOfRole(
            groupRoleToProjectRole(group.role)
        )
        if (permissions.length === 0) {
            residual.push({
                ...group,
                unfoldedDetail: `group "${group.groupName}" grants ${group.role} to ${subject}, but the mapped project role yields no catalog permissions; not folded`,
            })
            continue
        }
        foldedGroupGrantIds.add(group.grantId)
        grants.push({
            id: `group:${group.grantId}`,
            roleId: null,
            source: 'group',
            role: `${group.groupName} (${group.role})`,
            roleScope: requested.scope,
            permissions: [...permissions],
            scope: requested.scope,
            scopeId: requested.scopeId,
            effect: 'allow',
            expiresAt: null,
            notBefore: null,
            condition: null,
            inherited:
                requested.scope === 'group'
                    ? group.groupId !== requested.scopeId
                    : requested.scope === 'environment',
        })
    }

    return { grants, residual, foldedGroupGrantIds }
}

/** The permissions an explicit deny removed; used for the `denied` array of explain/simulate. */
export function deniedPermissions(
    decisions: readonly PermissionDecision[]
): string[] {
    return decisions
        .filter(
            (decision) =>
                !decision.allowed && decision.reason.startsWith('denied by ')
        )
        .map((decision) => decision.permission)
}

/**
 * Everything explain can see but cannot attribute to a catalog permission.
 *
 * Pure and total: each rule below names ONE way access escapes the catalog
 * model, and the caller reports the entries instead of dropping them — an
 * explanation that silently omits visible access claims a completeness it
 * does not have. Sorted by source, then detail (then permissions, so equal
 * source/detail pairs — two unresolved grants — still order deterministically).
 *
 * - `undeclared`: permission strings in grants that no catalog declares. They
 *   may be checked in code with no declaration; the evaluator cannot allow
 *   them, but hiding them would understate what the rows say.
 * - `unresolved-role`: a grant naming a role id whose row is gone. Its
 *   permissions are listed as stored on the grant's (missing) role join —
 *   here, whatever the grant carried.
 * - `group`: one entry per RESIDUAL group grant (one that could not be folded:
 *   unknown role, outside the requested scope, or a scope that does not fold
 *   group grants), with NO permissions. Folded group grants are passed in
 *   `grants` instead and are skipped here.
 */
export function unattributedSources(input: {
    readonly grants: readonly EvaluatedGrant[]
    readonly groupGrants: readonly GroupGrantRecord[]
    readonly isDeclared: (permission: string) => boolean
    /** Grants already folded into `grants`; never reported as unattributed. */
    readonly foldedGroupGrantIds?: ReadonlySet<string>
}): UnattributedEntry[] {
    const entries: UnattributedEntry[] = []

    const undeclared = [
        ...new Set(
            input.grants.flatMap((grant) =>
                grant.permissions.filter(
                    (permission) => !input.isDeclared(permission)
                )
            )
        ),
    ].sort()
    if (undeclared.length > 0) {
        entries.push({
            source: 'undeclared',
            detail: 'not in the platform catalog; checked in code with no declaration',
            permissions: undeclared,
        })
    }

    for (const grant of input.grants) {
        if (grant.roleId !== null && grant.role === null) {
            entries.push({
                source: 'unresolved-role',
                detail: 'the grant names a role that no longer exists',
                permissions: [...new Set(grant.permissions)].sort(),
            })
        }
    }

    for (const group of input.groupGrants) {
        if (input.foldedGroupGrantIds?.has(group.grantId) === true) continue
        const subject = groupSubject(group)
        entries.push({
            source: 'group',
            detail:
                group.unfoldedDetail ??
                `group "${group.groupName}" grants ${group.role} to ${subject}; the group ladder is resolved by the project service and is not folded into this platform permission set`,
            permissions: [],
        })
    }

    return entries.sort(
        (left, right) =>
            left.source.localeCompare(right.source) ||
            left.detail.localeCompare(right.detail) ||
            left.permissions
                .join('\n')
                .localeCompare(right.permissions.join('\n'))
    )
}
