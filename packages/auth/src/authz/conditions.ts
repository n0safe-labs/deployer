import type {
    Condition,
    ConditionRefusal,
    ConditionVerdict,
    Facts,
    GrantCondition,
    GrantConditionKind,
    PermissionViolation,
} from './types'

/**
 * Persisted grant-condition evaluation (`AUTHZ-002`, `AUTHZ-053`).
 *
 * One evaluator for every live path: the shared authz gate, identity's permission
 * resolver and identity's explain/simulate. Params are validated defensively; a
 * malformed predicate fails closed as `unknown-condition`, a missing fact fails
 * closed as `missing-request-fact` (or `client_ip_unavailable` for client IP).
 */

interface ParsedAddress {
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

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const CONDITION_KINDS: ReadonlySet<string> = new Set([
    'owner',
    'environment',
    'time',
    'ip',
    'cidr',
    'ip-range',
    'weekday',
])

function isConditionKind(value: unknown): value is GrantConditionKind {
    return typeof value === 'string' && CONDITION_KINDS.has(value)
}

export interface StoredConditionColumns {
    readonly conditionJson: unknown
    readonly conditionKind: string | null
    readonly conditionParams: unknown
    readonly conditionReason: string | null
}

export type StoredGrantCondition = GrantCondition & {
    readonly reason: string | null
}

/**
 * Parse the typed condition of a grant row from the sibling table or the JSONB fallback.
 *
 * An unrecognised or malformed condition is preserved as `unknown` so the evaluator
 * fails closed; dropping it would turn it into an unconditional allow. A deny carrying
 * only `{ reason }` is a plain deny (`null`) when `effect` is `deny` (or unknown), and
 * fails closed as `unknown` when `effect` is `allow`.
 */
export function parseStoredGrantCondition(
    row: StoredConditionColumns,
    effect?: 'allow' | 'deny'
): StoredGrantCondition | null {
    if (typeof row.conditionKind === 'string' && row.conditionKind.length > 0) {
        const params = isRecord(row.conditionParams) ? row.conditionParams : {}
        if (isConditionKind(row.conditionKind)) {
            return {
                kind: row.conditionKind,
                params,
                reason: row.conditionReason,
            }
        }
        return {
            kind: 'unknown',
            params: { ...params, rawKind: row.conditionKind },
            reason: row.conditionReason,
        }
    }
    if (isRecord(row.conditionJson)) {
        const rawKind = row.conditionJson.kind
        const rest = Object.fromEntries(
            Object.entries(row.conditionJson).filter(
                ([key]) => key !== 'kind' && key !== 'reason'
            )
        )
        const reason =
            typeof row.conditionJson.reason === 'string'
                ? row.conditionJson.reason
                : null
        if (isConditionKind(rawKind)) {
            return { kind: rawKind, params: rest, reason }
        }
        // A deny with only `{reason}` carries no predicate: a plain deny.
        if (rawKind === undefined && Object.keys(rest).length === 0) {
            if (effect === 'allow') {
                return {
                    kind: 'unknown',
                    params: { rawKind: '(malformed)' },
                    reason,
                }
            }
            return null
        }
        return {
            kind: 'unknown',
            params: {
                ...rest,
                rawKind: typeof rawKind === 'string' ? rawKind : '(missing)',
            },
            reason,
        }
    }
    if (row.conditionJson !== null && row.conditionJson !== undefined) {
        return {
            kind: 'unknown',
            params: { rawKind: '(malformed)' },
            reason: null,
        }
    }
    return null
}

/** The typed grant condition a stored row contributes, or undefined when unconditional. */
export function conditionFromStoredGrant(
    row: StoredConditionColumns,
    effect?: 'allow' | 'deny'
): GrantCondition | undefined {
    const parsed = parseStoredGrantCondition(row, effect)
    return parsed === null
        ? undefined
        : { kind: parsed.kind, params: parsed.params }
}

/** Whether a typed condition matches the decision facts, with a typed refusal on failure. */
export function evaluateCondition(
    condition: Condition,
    facts: Facts
): ConditionVerdict {
    if ('ownerOnly' in condition) {
        return facts.ownerId === facts.actorId
            ? { ok: true }
            : {
                  ok: false,
                  refusal: 'condition-not-met',
                  reason: 'owner only',
              }
    }

    if ('notEnvironment' in condition) {
        if (condition.notEnvironment !== undefined) {
            const kind = facts.environmentKind ?? null
            if (kind !== null && condition.notEnvironment.includes(kind)) {
                return {
                    ok: false,
                    refusal: 'condition-not-met',
                    reason: `not allowed in ${kind}`,
                }
            }
        }
        return { ok: true }
    }

    if ('kind' in condition) {
        return evaluateTypedCondition(condition, facts)
    }

    return {
        ok: false,
        refusal: 'unknown-condition',
        reason: 'malformed condition (fail-closed)',
    }
}

function evaluateTypedCondition(
    condition: GrantCondition,
    facts: Facts
): ConditionVerdict {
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
            return ownerId === facts.actorId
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
            if (
                facts.environmentKind === undefined ||
                facts.environmentKind === null
            )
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
            const now = facts.now
            const rawNotBefore = params.notBefore
            const rawNotAfter = params.notAfter
            if (
                (rawNotBefore !== undefined &&
                    typeof rawNotBefore !== 'string') ||
                (rawNotAfter !== undefined && typeof rawNotAfter !== 'string')
            )
                return {
                    ok: false,
                    refusal: 'unknown-condition',
                    reason: 'time condition has an invalid window',
                }
            const notBefore =
                typeof rawNotBefore === 'string'
                    ? Date.parse(rawNotBefore)
                    : null
            const notAfter =
                typeof rawNotAfter === 'string' ? Date.parse(rawNotAfter) : null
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
            if (facts.ip === undefined || facts.ip.length === 0)
                return {
                    ok: false,
                    refusal: 'client_ip_unavailable',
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
            if (facts.ip === undefined || facts.ip.length === 0)
                return {
                    ok: false,
                    refusal: 'client_ip_unavailable',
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
            if (facts.ip === undefined || facts.ip.length === 0)
                return {
                    ok: false,
                    refusal: 'client_ip_unavailable',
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
            const today = new Date(facts.now).getUTCDay()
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
        default: {
            const rawKind = String(kind)
            return {
                ok: false,
                refusal: 'unknown-condition',
                reason: `unknown condition kind "${rawKind}" (fail-closed)`,
            }
        }
    }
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
        default:
            return `unknown condition kind "${String(kind)}" (refused, fail-closed)`
    }
}

/** Map a condition refusal to the typed violation shape explain/simulate and decisions carry. */
export function conditionViolation(input: {
    readonly refusal: ConditionRefusal
    readonly permission: string | null
    readonly grantId: string | null
    readonly detail: string
}): PermissionViolation {
    switch (input.refusal) {
        case 'client_ip_unavailable':
            return {
                code: 'client_ip_unavailable',
                permission: input.permission,
                grantId: input.grantId,
                dependency: 'trusted_proxy_client_ip',
                detail: input.detail,
            }
        case 'condition-not-met':
            return {
                code: 'condition_not_met',
                permission: input.permission,
                grantId: input.grantId,
                dependency: null,
                detail: input.detail,
            }
        case 'unknown-condition':
            return {
                code: 'unknown_condition',
                permission: input.permission,
                grantId: input.grantId,
                dependency: null,
                detail: input.detail,
            }
        case 'missing-request-fact':
            return {
                code: 'missing_request_fact',
                permission: input.permission,
                grantId: input.grantId,
                dependency: null,
                detail: input.detail,
            }
    }
}
