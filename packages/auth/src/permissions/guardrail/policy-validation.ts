import {
    PERMISSIONS,
    type Risk,
    type ScopeKind,
    type StepUpMethod,
} from '../../authz'
import { validatedDFilterSchema } from '../../rules/rule-validator/rule-validator'

import type { GuardrailLimit, GuardrailRequirement } from './guardrail'
import type { DFilter } from '../../rules/types'

/** A stored guardrail policy is bounded so a malformed row cannot become a denial-of-service or bypass. */
export const GUARDRAIL_ID_MAX = 128
export const GUARDRAIL_REASON_MIN = 1
export const GUARDRAIL_REASON_MAX = 500
export const GUARDRAIL_PRIORITY_MIN = 0
export const GUARDRAIL_PRIORITY_MAX = 10_000
export const GUARDRAIL_REQUIREMENTS_MAX = 8
export const GUARDRAIL_MATCH_KEYS_MAX = 16
export const GUARDRAIL_MATCH_VALUES_MAX = 100
export const GUARDRAIL_MATCH_STRING_MAX = 128
export const GUARDRAIL_CONDITION_BYTES_MAX = 16_384
export const GUARDRAIL_STEP_UP_MAX_AGE_MAX = 86_400
export const GUARDRAIL_APPROVAL_COUNT_MAX = 10
export const GUARDRAIL_APPROVAL_TTL_MAX = 86_400
export const GUARDRAIL_REASON_LENGTH_MAX = 2_000
export const GUARDRAIL_COOLDOWN_MAX = 86_400
export const GUARDRAIL_LIMIT_MAX = 1_000_000
export const GUARDRAIL_LIMIT_WINDOW_MAX = 2_592_000

const RISKS: readonly Risk[] = [
    'read',
    'write',
    'destructive',
    'reveal',
    'admin',
]
const SCOPE_KINDS: readonly ScopeKind[] = [
    'platform',
    'project',
    'group',
    'environment',
    'service',
    'node',
]
const STEP_UP_METHODS: readonly StepUpMethod[] = ['passkey', 'totp']
const LIMIT_KEYS: readonly GuardrailLimit['key'][] = [
    'actor',
    'token',
    'project',
    'ip',
]
const MATCH_KEYS = new Set([
    'permission',
    'risk',
    'scopeKind',
    'credential',
    'principal',
    'environmentKind',
])

export type GuardrailValidationIssueCode =
    'missing' | 'type' | 'enum' | 'range' | 'length' | 'shape' | 'unexpected'

export interface GuardrailValidationIssue {
    readonly path: string
    readonly code: GuardrailValidationIssueCode
    readonly message: string
}

export type GuardrailValidationResult<T> =
    | { readonly ok: true; readonly value: T }
    | {
          readonly ok: false
          readonly issues: readonly GuardrailValidationIssue[]
      }

export type GuardrailMode = 'off' | 'shadow' | 'enforce'
export type GuardrailEffect = 'deny' | 'require' | 'limit'

export type StoredGuardrailRequirements =
    | { readonly reason: string }
    | { readonly requirements: readonly GuardrailRequirement[] }

export interface GuardrailPolicyFields {
    readonly mode: GuardrailMode
    readonly effect: GuardrailEffect
    readonly priority: number
    readonly match: Readonly<Record<string, unknown>>
    readonly condition: DFilter | null
    readonly requirements: StoredGuardrailRequirements | null
    readonly limit: GuardrailLimit | null
    readonly enabled: boolean
}

export interface StoredGuardrailPolicy extends GuardrailPolicyFields {
    readonly id: string
    readonly builtin: boolean
}

export type GuardrailPolicyDraft = GuardrailPolicyFields

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const isIntegerInRange = (
    value: unknown,
    min: number,
    max: number
): value is number =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max

const isNonEmptyString = (value: unknown, max: number): value is string =>
    typeof value === 'string' && value.trim().length > 0 && value.length <= max

const issue = (
    issues: GuardrailValidationIssue[],
    path: string,
    code: GuardrailValidationIssueCode,
    message: string
): void => {
    issues.push({ path, code, message })
}

const validateStringList = (
    issues: GuardrailValidationIssue[],
    value: unknown,
    path: string,
    options: { readonly maxItems: number; readonly maxLength: number }
): readonly string[] | null => {
    if (typeof value === 'string') {
        if (!isNonEmptyString(value, options.maxLength)) {
            issue(
                issues,
                path,
                'length',
                `must be a non-empty string no longer than ${String(options.maxLength)} characters`
            )
            return null
        }
        return [value]
    }
    if (!Array.isArray(value) || value.length === 0) {
        issue(
            issues,
            path,
            'type',
            'must be a non-empty string or array of strings'
        )
        return null
    }
    if (value.length > options.maxItems) {
        issue(
            issues,
            path,
            'range',
            `must contain at most ${String(options.maxItems)} entries`
        )
    }
    const values: string[] = []
    for (const [index, entry] of value.entries()) {
        if (!isNonEmptyString(entry, options.maxLength)) {
            issue(
                issues,
                `${path}[${String(index)}]`,
                'length',
                `must be a non-empty string no longer than ${String(options.maxLength)} characters`
            )
            continue
        }
        values.push(entry)
    }
    return values
}

const validatePermissionPattern = (
    issues: GuardrailValidationIssue[],
    value: string,
    path: string
): void => {
    if (!/^(?:[a-z0-9_.:-]+\*?|\*)$/.test(value)) {
        issue(
            issues,
            path,
            'shape',
            'must be a declared permission name or a trailing-* pattern'
        )
    }
}

const validateEnumList = <T extends string>(
    issues: GuardrailValidationIssue[],
    value: unknown,
    path: string,
    allowed: readonly T[],
    maxItems: number
): void => {
    if (typeof value === 'string') {
        if (!allowed.includes(value as T)) {
            issue(issues, path, 'enum', `must be one of: ${allowed.join(', ')}`)
        }
        return
    }
    if (!Array.isArray(value) || value.length === 0) {
        issue(issues, path, 'type', 'must be a string or non-empty array')
        return
    }
    if (value.length > maxItems) {
        issue(
            issues,
            path,
            'range',
            `must contain at most ${String(maxItems)} entries`
        )
    }
    for (const [index, entry] of value.entries()) {
        if (typeof entry !== 'string' || !allowed.includes(entry as T)) {
            issue(
                issues,
                `${path}[${String(index)}]`,
                'enum',
                `must be one of: ${allowed.join(', ')}`
            )
        }
    }
}

const validateMatch = (
    issues: GuardrailValidationIssue[],
    value: unknown
): Readonly<Record<string, unknown>> => {
    if (!isPlainRecord(value)) {
        issue(issues, 'match', 'type', 'must be an object')
        return {}
    }
    const keys = Object.keys(value)
    if (keys.length > GUARDRAIL_MATCH_KEYS_MAX) {
        issue(
            issues,
            'match',
            'range',
            `must have at most ${String(GUARDRAIL_MATCH_KEYS_MAX)} keys`
        )
    }
    const normalized: Record<string, unknown> = {}
    for (const key of keys) {
        const fieldPath = `match.${key}`
        if (!MATCH_KEYS.has(key)) {
            issue(issues, fieldPath, 'unexpected', 'unknown match field')
            continue
        }
        const raw = value[key]
        if (raw === undefined) continue
        if (key === 'permission') {
            const permissions = validateStringList(issues, raw, fieldPath, {
                maxItems: GUARDRAIL_MATCH_VALUES_MAX,
                maxLength: GUARDRAIL_MATCH_STRING_MAX,
            })
            if (permissions !== null) {
                for (const [index, pattern] of permissions.entries()) {
                    validatePermissionPattern(
                        issues,
                        pattern,
                        Array.isArray(raw)
                            ? `${fieldPath}[${String(index)}]`
                            : fieldPath
                    )
                }
                normalized[key] = Array.isArray(raw)
                    ? permissions
                    : permissions[0]
            }
            continue
        }
        if (key === 'risk') {
            validateEnumList(issues, raw, fieldPath, RISKS, RISKS.length)
            if (
                typeof raw === 'string' ||
                (Array.isArray(raw) &&
                    raw.every((entry) => typeof entry === 'string'))
            ) {
                normalized[key] = raw
            }
            continue
        }
        if (key === 'scopeKind') {
            validateEnumList(
                issues,
                raw,
                fieldPath,
                SCOPE_KINDS,
                SCOPE_KINDS.length
            )
            if (
                typeof raw === 'string' ||
                (Array.isArray(raw) &&
                    raw.every((entry) => typeof entry === 'string'))
            ) {
                normalized[key] = raw
            }
            continue
        }
        const strings = validateStringList(issues, raw, fieldPath, {
            maxItems: 8,
            maxLength: 64,
        })
        if (strings !== null) {
            normalized[key] = Array.isArray(raw) ? strings : strings[0]
        }
    }
    return normalized
}

const validateRequirement = (
    issues: GuardrailValidationIssue[],
    value: unknown,
    path: string
): GuardrailRequirement | null => {
    if (!isPlainRecord(value)) {
        issue(issues, path, 'type', 'requirement must be an object')
        return null
    }
    const kind = value.kind
    if (
        kind !== 'step-up' &&
        kind !== 'approval' &&
        kind !== 'reason' &&
        kind !== 'cooldown'
    ) {
        issue(
            issues,
            `${path}.kind`,
            'enum',
            'must be one of: step-up, approval, reason, cooldown'
        )
        return null
    }
    const allowedKeys =
        kind === 'step-up'
            ? ['kind', 'maxAgeSec', 'methods']
            : kind === 'approval'
              ? ['kind', 'count', 'ttlSec', 'excludeRequester']
              : kind === 'reason'
                ? ['kind', 'minLength']
                : ['kind', 'seconds']
    for (const key of Object.keys(value)) {
        if (!allowedKeys.includes(key)) {
            issue(issues, `${path}.${key}`, 'unexpected', 'unknown field')
        }
    }
    if (kind === 'step-up') {
        if (
            !isIntegerInRange(value.maxAgeSec, 1, GUARDRAIL_STEP_UP_MAX_AGE_MAX)
        ) {
            issue(
                issues,
                `${path}.maxAgeSec`,
                'range',
                `must be an integer between 1 and ${String(GUARDRAIL_STEP_UP_MAX_AGE_MAX)}`
            )
        }
        const methods = value.methods
        if (!Array.isArray(methods) || methods.length === 0) {
            issue(
                issues,
                `${path}.methods`,
                'type',
                'must be a non-empty array of step-up methods'
            )
        } else {
            if (methods.length > STEP_UP_METHODS.length) {
                issue(
                    issues,
                    `${path}.methods`,
                    'range',
                    'contains too many methods'
                )
            }
            const seen = new Set<string>()
            for (const [index, method] of methods.entries()) {
                if (
                    typeof method !== 'string' ||
                    !STEP_UP_METHODS.includes(method as StepUpMethod)
                ) {
                    issue(
                        issues,
                        `${path}.methods[${String(index)}]`,
                        'enum',
                        'must be passkey or totp'
                    )
                } else if (seen.has(method)) {
                    issue(
                        issues,
                        `${path}.methods[${String(index)}]`,
                        'shape',
                        'duplicate step-up method'
                    )
                } else {
                    seen.add(method)
                }
            }
        }
        if (
            !isIntegerInRange(
                value.maxAgeSec,
                1,
                GUARDRAIL_STEP_UP_MAX_AGE_MAX
            ) ||
            !Array.isArray(methods) ||
            methods.length === 0
        ) {
            return null
        }
        return {
            kind: 'step-up',
            maxAgeSec: value.maxAgeSec,
            methods: methods as readonly StepUpMethod[],
        }
    }
    if (kind === 'approval') {
        if (!isIntegerInRange(value.count, 1, GUARDRAIL_APPROVAL_COUNT_MAX)) {
            issue(
                issues,
                `${path}.count`,
                'range',
                `must be an integer between 1 and ${String(GUARDRAIL_APPROVAL_COUNT_MAX)}`
            )
        }
        if (!isIntegerInRange(value.ttlSec, 1, GUARDRAIL_APPROVAL_TTL_MAX)) {
            issue(
                issues,
                `${path}.ttlSec`,
                'range',
                `must be an integer between 1 and ${String(GUARDRAIL_APPROVAL_TTL_MAX)}`
            )
        }
        if (typeof value.excludeRequester !== 'boolean') {
            issue(
                issues,
                `${path}.excludeRequester`,
                'type',
                'must be a boolean'
            )
        }
        if (
            !isIntegerInRange(value.count, 1, GUARDRAIL_APPROVAL_COUNT_MAX) ||
            !isIntegerInRange(value.ttlSec, 1, GUARDRAIL_APPROVAL_TTL_MAX) ||
            typeof value.excludeRequester !== 'boolean'
        ) {
            return null
        }
        return {
            kind: 'approval',
            count: value.count,
            ttlSec: value.ttlSec,
            excludeRequester: value.excludeRequester,
        }
    }
    if (kind === 'reason') {
        if (
            !isIntegerInRange(value.minLength, 1, GUARDRAIL_REASON_LENGTH_MAX)
        ) {
            issue(
                issues,
                `${path}.minLength`,
                'range',
                `must be an integer between 1 and ${String(GUARDRAIL_REASON_LENGTH_MAX)}`
            )
            return null
        }
        return { kind: 'reason', minLength: value.minLength }
    }
    if (!isIntegerInRange(value.seconds, 1, GUARDRAIL_COOLDOWN_MAX)) {
        issue(
            issues,
            `${path}.seconds`,
            'range',
            `must be an integer between 1 and ${String(GUARDRAIL_COOLDOWN_MAX)}`
        )
        return null
    }
    return { kind: 'cooldown', seconds: value.seconds }
}

const validateRequirements = (
    issues: GuardrailValidationIssue[],
    value: unknown
): StoredGuardrailRequirements | null => {
    if (!isPlainRecord(value)) {
        issue(
            issues,
            'requirements',
            'type',
            'must be an object describing the effect requirements'
        )
        return null
    }
    const requirements = value.requirements
    if (!Array.isArray(requirements) || requirements.length === 0) {
        issue(
            issues,
            'requirements.requirements',
            'type',
            'must be a non-empty array of requirements'
        )
        return null
    }
    if (requirements.length > GUARDRAIL_REQUIREMENTS_MAX) {
        issue(
            issues,
            'requirements.requirements',
            'range',
            `must contain at most ${String(GUARDRAIL_REQUIREMENTS_MAX)} requirements`
        )
    }
    for (const key of Object.keys(value)) {
        if (key !== 'requirements') {
            issue(issues, `requirements.${key}`, 'unexpected', 'unknown field')
        }
    }
    const parsed: GuardrailRequirement[] = []
    const kinds = new Set<string>()
    for (const [index, entry] of requirements.entries()) {
        const path = `requirements.requirements[${String(index)}]`
        const requirement = validateRequirement(issues, entry, path)
        if (requirement === null) continue
        if (kinds.has(requirement.kind)) {
            issue(issues, `${path}.kind`, 'shape', 'duplicate requirement kind')
            continue
        }
        kinds.add(requirement.kind)
        parsed.push(requirement)
    }
    if (parsed.length === 0) return null
    return { requirements: parsed }
}

const validateDenyRequirements = (
    issues: GuardrailValidationIssue[],
    value: unknown
): StoredGuardrailRequirements | null => {
    if (!isPlainRecord(value)) {
        issue(
            issues,
            'requirements',
            'type',
            'a deny policy must carry { reason }'
        )
        return null
    }
    for (const key of Object.keys(value)) {
        if (key !== 'reason') {
            issue(issues, `requirements.${key}`, 'unexpected', 'unknown field')
        }
    }
    const reason = value.reason
    if (
        typeof reason !== 'string' ||
        reason.trim().length < GUARDRAIL_REASON_MIN
    ) {
        issue(
            issues,
            'requirements.reason',
            'missing',
            'a deny policy must state a reason'
        )
        return null
    }
    if (reason.trim().length > GUARDRAIL_REASON_MAX) {
        issue(
            issues,
            'requirements.reason',
            'length',
            `reason must be no longer than ${String(GUARDRAIL_REASON_MAX)} characters`
        )
        return null
    }
    return { reason: reason.trim() }
}

const validateLimit = (
    issues: GuardrailValidationIssue[],
    value: unknown
): GuardrailLimit | null => {
    if (!isPlainRecord(value)) {
        issue(issues, 'limit', 'type', 'limit must be an object')
        return null
    }
    const allowedKeys = ['key', 'max', 'windowSec']
    for (const key of Object.keys(value)) {
        if (!allowedKeys.includes(key)) {
            issue(issues, `limit.${key}`, 'unexpected', 'unknown field')
        }
    }
    if (
        typeof value.key !== 'string' ||
        !LIMIT_KEYS.includes(value.key as GuardrailLimit['key'])
    ) {
        issue(
            issues,
            'limit.key',
            'enum',
            'must be one of: actor, token, project, ip'
        )
    }
    if (!isIntegerInRange(value.max, 1, GUARDRAIL_LIMIT_MAX)) {
        issue(
            issues,
            'limit.max',
            'range',
            `must be an integer between 1 and ${String(GUARDRAIL_LIMIT_MAX)}`
        )
    }
    if (!isIntegerInRange(value.windowSec, 1, GUARDRAIL_LIMIT_WINDOW_MAX)) {
        issue(
            issues,
            'limit.windowSec',
            'range',
            `must be an integer between 1 and ${String(GUARDRAIL_LIMIT_WINDOW_MAX)}`
        )
    }
    if (
        typeof value.key !== 'string' ||
        !LIMIT_KEYS.includes(value.key as GuardrailLimit['key']) ||
        !isIntegerInRange(value.max, 1, GUARDRAIL_LIMIT_MAX) ||
        !isIntegerInRange(value.windowSec, 1, GUARDRAIL_LIMIT_WINDOW_MAX)
    ) {
        return null
    }
    return {
        key: value.key as GuardrailLimit['key'],
        max: value.max,
        windowSec: value.windowSec,
    }
}

const validateCondition = (
    issues: GuardrailValidationIssue[],
    value: unknown
): DFilter | null => {
    if (value === undefined || value === null) return null
    if (!isPlainRecord(value)) {
        issue(issues, 'condition', 'type', 'condition must be a DFilter object')
        return null
    }
    if (Object.keys(value).length === 0) {
        issue(issues, 'condition', 'shape', 'condition must not be empty')
        return null
    }
    let serialized: string
    try {
        serialized = JSON.stringify(value)
    } catch {
        issue(
            issues,
            'condition',
            'shape',
            'condition must be JSON-serializable'
        )
        return null
    }
    if (serialized.length > GUARDRAIL_CONDITION_BYTES_MAX) {
        issue(
            issues,
            'condition',
            'length',
            `condition must be no larger than ${String(GUARDRAIL_CONDITION_BYTES_MAX)} bytes`
        )
        return null
    }
    const parsed = validatedDFilterSchema.safeParse(value)
    if (!parsed.success) {
        for (const parsedIssue of parsed.error.issues) {
            issue(
                issues,
                ['condition', ...parsedIssue.path.map(String)].join('.'),
                'shape',
                parsedIssue.message
            )
        }
        return null
    }
    return parsed.data as DFilter
}

const validateFields = (
    input: Record<string, unknown>,
    issues: GuardrailValidationIssue[]
): GuardrailPolicyFields | null => {
    const mode = input.mode
    if (mode !== 'off' && mode !== 'shadow' && mode !== 'enforce') {
        issue(issues, 'mode', 'enum', 'must be one of: off, shadow, enforce')
    }
    const effect = input.effect
    if (effect !== 'deny' && effect !== 'require' && effect !== 'limit') {
        issue(issues, 'effect', 'enum', 'must be one of: deny, require, limit')
    }
    if (
        !isIntegerInRange(
            input.priority,
            GUARDRAIL_PRIORITY_MIN,
            GUARDRAIL_PRIORITY_MAX
        )
    ) {
        issue(
            issues,
            'priority',
            'range',
            `must be an integer between ${String(GUARDRAIL_PRIORITY_MIN)} and ${String(GUARDRAIL_PRIORITY_MAX)}`
        )
    }
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
        issue(issues, 'enabled', 'type', 'must be a boolean')
    }
    const match = validateMatch(issues, input.match)
    const condition = validateCondition(issues, input.condition)

    let requirements: StoredGuardrailRequirements | null = null
    let limit: GuardrailLimit | null = null

    if (effect === 'deny') {
        requirements = validateDenyRequirements(issues, input.requirements)
        if (input.limit !== undefined && input.limit !== null) {
            issue(issues, 'limit', 'shape', 'deny policies cannot have a limit')
        }
    } else if (effect === 'require') {
        requirements = validateRequirements(issues, input.requirements)
        if (input.limit !== undefined && input.limit !== null) {
            issue(
                issues,
                'limit',
                'shape',
                'require policies cannot have a limit'
            )
        }
    } else if (effect === 'limit') {
        limit = validateLimit(issues, input.limit)
        if (input.requirements !== undefined && input.requirements !== null) {
            issue(
                issues,
                'requirements',
                'shape',
                'limit policies cannot have requirements'
            )
        }
    }

    if (issues.length > 0) return null
    if (
        (mode !== 'off' && mode !== 'shadow' && mode !== 'enforce') ||
        (effect !== 'deny' && effect !== 'require' && effect !== 'limit') ||
        !isIntegerInRange(
            input.priority,
            GUARDRAIL_PRIORITY_MIN,
            GUARDRAIL_PRIORITY_MAX
        )
    ) {
        return null
    }
    return {
        mode,
        effect,
        priority: input.priority,
        match,
        condition,
        requirements,
        limit,
        enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
    }
}

/** Validate the fields of a guardrail policy draft (create/update before it is persisted). */
export function validateGuardrailPolicyDraft(
    input: unknown
): GuardrailValidationResult<GuardrailPolicyDraft> {
    const issues: GuardrailValidationIssue[] = []
    if (!isPlainRecord(input)) {
        issue(issues, '', 'type', 'policy must be an object')
        return { ok: false, issues }
    }
    const allowed = new Set([
        'mode',
        'effect',
        'priority',
        'match',
        'condition',
        'requirements',
        'limit',
        'enabled',
    ])
    for (const key of Object.keys(input)) {
        if (!allowed.has(key)) {
            issue(issues, key, 'unexpected', 'unknown field')
        }
    }
    const value = validateFields(input, issues)
    return value === null ? { ok: false, issues } : { ok: true, value }
}

/** Validate a stored `authz_policies` row before it is mapped into the evaluator. */
export function validateStoredGuardrailPolicy(
    input: unknown
): GuardrailValidationResult<StoredGuardrailPolicy> {
    const issues: GuardrailValidationIssue[] = []
    if (!isPlainRecord(input)) {
        issue(issues, '', 'type', 'policy must be an object')
        return { ok: false, issues }
    }
    const allowed = new Set([
        'id',
        'mode',
        'effect',
        'priority',
        'match',
        'condition',
        'requirements',
        'limit',
        'enabled',
        'builtin',
        'createdAt',
        'updatedAt',
    ])
    for (const key of Object.keys(input)) {
        if (!allowed.has(key)) {
            issue(issues, key, 'unexpected', 'unknown field')
        }
    }
    if (!isNonEmptyString(input.id, GUARDRAIL_ID_MAX)) {
        issue(
            issues,
            'id',
            'length',
            `must be a non-empty string no longer than ${String(GUARDRAIL_ID_MAX)} characters`
        )
    }
    if (input.builtin !== undefined && typeof input.builtin !== 'boolean') {
        issue(issues, 'builtin', 'type', 'must be a boolean')
    }
    const value = validateFields(input, issues)
    if (
        value === null ||
        typeof input.id !== 'string' ||
        !isNonEmptyString(input.id, GUARDRAIL_ID_MAX)
    ) {
        return { ok: false, issues }
    }
    return {
        ok: true,
        value: {
            ...value,
            id: input.id,
            builtin: typeof input.builtin === 'boolean' ? input.builtin : false,
        },
    }
}

/** A compact sentence for a typed refusal; the issues themselves stay available to the caller. */
export function guardrailValidationSummary(
    issues: readonly GuardrailValidationIssue[]
): string {
    return issues
        .map((entry) =>
            entry.path.length === 0
                ? entry.message
                : `${entry.path}: ${entry.message}`
        )
        .join('; ')
}

/** Expand a stored permission pattern (exact or trailing `*`) against the declared catalogue. */
export function expandPermissionPattern(pattern: string): readonly string[] {
    if (pattern === '*') return Object.keys(PERMISSIONS)
    if (pattern.endsWith('*')) {
        const prefix = pattern.slice(0, -1)
        return Object.keys(PERMISSIONS).filter((permission) =>
            permission.startsWith(prefix)
        )
    }
    return Object.prototype.hasOwnProperty.call(PERMISSIONS, pattern)
        ? [pattern]
        : []
}
