/**
 * Pure view-model rules for role templates, the template diff and the access preview.
 *
 * No React and no server call: the editor and the preview panel only render what these return.
 * The SERVER stays the authority — `templateDiff`, `effectiveExplain` and `simulate` come from
 * identity through the BFF — so nothing here re-implements a permission decision.
 */

import type {
    AccessEffectiveDecision,
    AccessEffectiveExplain,
    AccessRoleTemplate,
    AccessRoleViolation,
    AccessSimulation,
} from '@deployer/bff-contracts'

import { ROLE_SCOPES, type RoleScope } from './role-model'

/** The three lists a template comparison names. */
export type DiffKind = 'added' | 'removed' | 'retained'

export interface PermissionDiff {
    /** In the template, not in the current selection: applying it would grant these. */
    added: string[]
    /** In the current selection, not in the template: applying it would drop these. */
    removed: string[]
    /** In both. */
    retained: string[]
    /** Whether the template would change anything at all. */
    unchanged: boolean
}

function sorted(keys: Iterable<string>): string[] {
    return [...new Set(keys)].sort()
}

/**
 * Compare a template's permissions with the editor's current selection.
 *
 * The template is the proposal and `selected` is the current draft, so `added` is what applying
 * it would grant and `removed` what it would take away. `unchanged` saves the panel from drawing
 * an empty diff as if it were a change.
 */
export function templateDiffFromSelection(
    templatePermissions: readonly string[],
    selected: ReadonlySet<string>
): PermissionDiff {
    const proposed = new Set(templatePermissions)
    const added = sorted([...proposed].filter((key) => !selected.has(key)))
    const removed = sorted([...selected].filter((key) => !proposed.has(key)))
    const retained = sorted([...proposed].filter((key) => selected.has(key)))
    return {
        added,
        removed,
        retained,
        unchanged: added.length === 0 && removed.length === 0,
    }
}

/** The editor state a template can fill. */
export interface TemplateDraft {
    scope: RoleScope
    rank: number
    label: string
    description: string
    permissions?: readonly string[]
}

export interface TemplateDraftLimits {
    /** The highest rank this caller may assign; the contract's cap when absent. */
    maxRank?: number
}

/** The editor only offers these scopes; a `group` template keeps the draft's scope. */
function clampScope(templateScope: string, draftScope: RoleScope): RoleScope {
    return ROLE_SCOPES.includes(templateScope as RoleScope)
        ? (templateScope as RoleScope)
        : draftScope
}

/**
 * Fill a new role from a template.
 *
 * Scope and rank are clamped to what the editor can submit (`-1..maxRank`, and only the offered
 * scopes). Label and description are DEFAULTS: a non-empty draft value is kept so applying a
 * template can never erase something the operator typed. Permissions are replaced, de-duplicated
 * and sorted — the template is the starting point, and the diff panel shows exactly what moved.
 */
export function applyTemplateToDraft(
    template: Pick<
        AccessRoleTemplate,
        'scope' | 'rank' | 'label' | 'description' | 'permissions'
    >,
    draft: TemplateDraft,
    limits: TemplateDraftLimits = {}
): TemplateDraft {
    const maxRank = limits.maxRank ?? 10
    const rank = Number.isFinite(template.rank) ? Math.trunc(template.rank) : 0
    return {
        scope: clampScope(template.scope, draft.scope),
        permissions: sorted(template.permissions),
        rank: Math.min(maxRank, Math.max(-1, rank)),
        label: draft.label.trim() === '' ? template.label : draft.label,
        description:
            draft.description.trim() === ''
                ? (template.description ?? '')
                : draft.description,
    }
}

/** The status tone for one diff row; the word beside it carries the meaning too. */
export function diffTone(kind: DiffKind): 'live' | 'fault' | 'idle' {
    switch (kind) {
        case 'added':
            return 'live'
        case 'removed':
            return 'fault'
        case 'retained':
            return 'idle'
    }
}

/** "+3 / −1 permissions", or a sentence when nothing moves. */
export function summarizeDiff(diff: {
    added: readonly string[]
    removed: readonly string[]
}): string {
    if (diff.added.length === 0 && diff.removed.length === 0) {
        return 'No permission change'
    }
    return `+${String(diff.added.length)} / −${String(diff.removed.length)} permissions`
}

function listOf(keys: readonly string[], max = 6): string {
    if (keys.length <= max) return keys.join(', ')
    return `${keys.slice(0, max).join(', ')} and ${String(keys.length - max)} more`
}

/** The action segment of a `resource:action` permission. */
function actionOf(permission: string): string {
    const separator = permission.lastIndexOf(':')
    return separator < 0 ? permission : permission.slice(separator + 1)
}

/** A permission that changes the blast radius of an account, not merely its reach. */
export function isRiskyPermission(permission: string): boolean {
    const action = actionOf(permission)
    return action === 'reveal' || action === 'admin'
}

export interface SimulationSummary {
    before: string
    after: string
    added: string
    removed: string
    denied: string
    /** At least one added permission is `reveal` or `admin`: stop and read before saving. */
    risky: boolean
    riskyPermissions: string[]
}

function plural(count: number, word: string): string {
    return `${String(count)} ${word}${count === 1 ? '' : 's'}`
}

/** The proposal in words, plus the one flag that should stop an operator. */
export function simulationSummary(
    simulation: Pick<
        AccessSimulation,
        'before' | 'after' | 'added' | 'removed' | 'denied'
    >
): SimulationSummary {
    const riskyPermissions = sorted(simulation.added.filter(isRiskyPermission))
    return {
        before: `${plural(simulation.before.length, 'permission')} before`,
        after: `${plural(simulation.after.length, 'permission')} after`,
        added:
            simulation.added.length === 0
                ? 'Adds nothing'
                : `Adds ${listOf(sorted(simulation.added))}`,
        removed:
            simulation.removed.length === 0
                ? 'Removes nothing'
                : `Removes ${listOf(sorted(simulation.removed))}`,
        denied:
            simulation.denied.length === 0
                ? 'Nothing stays denied'
                : `Still denied: ${listOf(sorted(simulation.denied))}`,
        risky: riskyPermissions.length > 0,
        riskyPermissions,
    }
}

export interface EffectiveRow {
    permission: string
    allowed: boolean
    reason: string
    grantId: string | null
    source: string | null
    role: string | null
    condition: string | null
    conditionRefusal: AccessEffectiveDecision['conditionRefusal']
    violations: readonly AccessRoleViolation[]
    expiresAt: string | null
}

/**
 * Typed fail-closed refusals from a verdict, combining the top-level list with any per-decision
 * entries and de-duplicating by identity. Old identity output that omitted `violations` maps to
 * an empty list rather than an invented violation.
 */
export function liveViolations(input: {
    readonly violations?: readonly AccessRoleViolation[] | undefined
    readonly decisions: readonly {
        readonly violations?: readonly AccessRoleViolation[] | undefined
    }[]
}): AccessRoleViolation[] {
    const seen = new Set<string>()
    const result: AccessRoleViolation[] = []
    for (const violation of [
        ...(input.violations ?? []),
        ...input.decisions.flatMap((decision) => decision.violations ?? []),
    ]) {
        const key = [
            violation.code,
            violation.permission ?? '',
            violation.grantId ?? '',
            violation.dependency ?? '',
            violation.detail,
        ].join('\u0000')
        if (seen.has(key)) continue
        seen.add(key)
        result.push(violation)
    }
    return result
}

/** Human label for a typed violation code; an unknown future code falls back to itself. */
export function violationLabel(code: AccessRoleViolation['code']): string {
    switch (code) {
        case 'client_ip_unavailable':
            return 'Client IP unavailable'
        case 'node_selector_unresolved':
            return 'Node selector unresolved'
        case 'condition_not_met':
            return 'Condition not met'
        case 'unknown_condition':
            return 'Unknown condition'
        case 'missing_request_fact':
            return 'Missing request fact'
        default:
            return code
    }
}

/** Tone mark for a violation: missing dependencies and unknown conditions fault, un-met warns idle. */
export function violationTone(
    code: AccessRoleViolation['code']
): 'fault' | 'idle' {
    return code === 'condition_not_met' ? 'idle' : 'fault'
}

/** One line naming what a violation blocked and why. */
export function violationSummary(
    violation: Pick<AccessRoleViolation, 'permission' | 'grantId' | 'detail'>
): string {
    const permission =
        violation.permission === null ? '' : ` · ${violation.permission}`
    const grant =
        violation.grantId === null ? '' : ` · grant ${violation.grantId}`
    return `${violation.detail}${permission}${grant}`
}

/** Label for a decision's condition refusal; null when no condition refused it. */
export function conditionRefusalLabel(
    refusal: AccessEffectiveDecision['conditionRefusal']
): string | null {
    switch (refusal) {
        case 'missing-request-fact':
            return 'Missing request fact'
        case 'client_ip_unavailable':
            return 'Client IP unavailable'
        case 'unknown-condition':
            return 'Unknown condition'
        case 'condition-not-met':
            return 'Condition not met'
        default:
            return null
    }
}

/**
 * One row per evaluated permission, with the grant that produced it.
 *
 * The decision is the server's verdict; the grant is matched by id (or, when the decision names
 * none, by the first grant that carries the permission with the same effect). Permissions the
 * decision list did not enumerate are filled from `permissions`/`denied` so the panel never
 * silently omits an allowed capability.
 */
export function effectiveRows(explain: AccessEffectiveExplain): EffectiveRow[] {
    const grantById = new Map(explain.grants.map((grant) => [grant.id, grant]))
    const rows = new Map<string, EffectiveRow>()
    const add = (row: EffectiveRow) => {
        if (!rows.has(row.permission)) rows.set(row.permission, row)
    }

    for (const decision of explain.decisions) {
        const grant =
            (decision.grantId === null
                ? undefined
                : grantById.get(decision.grantId)) ??
            explain.grants.find(
                (entry) =>
                    entry.permissions.includes(decision.permission) &&
                    entry.effect === (decision.allowed ? 'allow' : 'deny')
            )
        add({
            permission: decision.permission,
            allowed: decision.allowed,
            reason: decision.reason,
            grantId: decision.grantId,
            source: grant?.source ?? null,
            role: grant?.role ?? null,
            condition:
                decision.conditions.length > 0
                    ? decision.conditions.join('; ')
                    : (grant?.condition?.summary ?? null),
            conditionRefusal: decision.conditionRefusal ?? null,
            violations: [...(decision.violations ?? [])],
            expiresAt: decision.expiresAt ?? grant?.expiresAt ?? null,
        })
    }

    for (const permission of explain.permissions) {
        add({
            permission,
            allowed: true,
            reason: 'Granted',
            grantId: null,
            source: null,
            role: null,
            condition: null,
            conditionRefusal: null,
            violations: [],
            expiresAt: null,
        })
    }
    for (const permission of explain.denied) {
        add({
            permission,
            allowed: false,
            reason: 'Denied',
            grantId: null,
            source: null,
            role: null,
            condition: null,
            conditionRefusal: null,
            violations: [],
            expiresAt: null,
        })
    }

    return [...rows.values()].sort((left, right) =>
        left.permission.localeCompare(right.permission)
    )
}

/** One sentence for the preview header. */
export function explainSummary(explain: AccessEffectiveExplain): string {
    if (explain.permission !== null && explain.allowed !== null) {
        return explain.allowed
            ? 'Allowed for this subject at this scope'
            : 'Denied for this subject at this scope'
    }
    return `${String(explain.permissions.length)} allowed · ${String(explain.denied.length)} denied · ${plural(explain.grants.length, 'grant')}`
}

/**
 * What an unattributed permission source is called. In `simulate`, folded group grants already
 * contribute permissions; a residual `group` entry is a grant the ladder could not fold.
 */
export function unattributedSourceLabel(
    source: string,
    context: 'explain' | 'simulate' = 'explain'
): string {
    switch (source) {
        case 'group':
            return context === 'simulate'
                ? 'Group grant (not folded)'
                : 'Group grant'
        case 'undeclared':
            return 'Undeclared capability'
        case 'unresolved-role':
            return 'Missing role'
        default:
            return source
    }
}

// ── Grant terms ──────────────────────────────────────────────────────────────

/** The typed condition kinds the identity evaluator accepts. */
export type GrantConditionKind =
    'owner' | 'environment' | 'time' | 'ip' | 'cidr' | 'ip-range' | 'weekday'

/** The editor's raw condition inputs; every one is optional and trimmed before sending. */
export interface GrantConditionFields {
    ownerId?: string | undefined
    environmentKind?: string | undefined
    notBefore?: string | undefined
    notAfter?: string | undefined
    ip?: string | undefined
    cidr?: string | undefined
    ipFrom?: string | undefined
    ipTo?: string | undefined
    weekdays?: readonly number[] | undefined
}

/**
 * A `datetime-local` (or ISO) value as the instant the contract expects.
 *
 * `null` for blank or unparseable input, never `Invalid Date`. The browser hands a local wall
 * time with no zone, so `new Date` resolves it in the operator's zone and `toISOString` carries
 * the real instant across the wire.
 */
export function localDateTimeToIso(value: string): string | null {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const date = new Date(trimmed)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/**
 * The params the identity evaluator reads, keyed exactly as it reads them.
 *
 * `owner` sends `ownerId`, `environment` sends `kind`, `time` sends `notBefore`/`notAfter`, and
 * `ip` sends `ip`. Empty fields are omitted rather than sent as `''`, so the server can refuse a
 * condition it cannot evaluate instead of silently matching everything.
 */
export function grantConditionParams(
    kind: GrantConditionKind,
    fields: GrantConditionFields
): Record<string, unknown> {
    const ownerId = (fields.ownerId ?? '').trim()
    const environment = (fields.environmentKind ?? '').trim()
    const ip = (fields.ip ?? '').trim()
    const cidr = (fields.cidr ?? '').trim()
    const ipFrom = (fields.ipFrom ?? '').trim()
    const ipTo = (fields.ipTo ?? '').trim()
    switch (kind) {
        case 'owner':
            return ownerId === '' ? {} : { ownerId }
        case 'environment':
            return environment === '' ? {} : { kind: environment }
        case 'time': {
            const notBefore = localDateTimeToIso(fields.notBefore ?? '')
            const notAfter = localDateTimeToIso(fields.notAfter ?? '')
            return {
                ...(notBefore === null ? {} : { notBefore }),
                ...(notAfter === null ? {} : { notAfter }),
            }
        }
        case 'ip':
            return ip === '' ? {} : { ip }
        case 'cidr':
            return cidr === '' ? {} : { cidr }
        case 'ip-range':
            return {
                ...(ipFrom === '' ? {} : { from: ipFrom }),
                ...(ipTo === '' ? {} : { to: ipTo }),
            }
        case 'weekday': {
            const days = [
                ...new Set(
                    (fields.weekdays ?? []).filter(
                        (day) => Number.isInteger(day) && day >= 0 && day <= 6
                    )
                ),
            ].sort((left, right) => left - right)
            return days.length === 0 ? {} : { days }
        }
    }
}

/** Shared labels so the editor and the preview always name the parameter they send. */
export const GRANT_CONDITION_LABEL: Readonly<
    Record<GrantConditionKind, string>
> = {
    owner: 'Owner id (`ownerId`)',
    environment: 'Environment kind (`kind`)',
    time: 'Time window (`notBefore` / `notAfter`)',
    ip: 'IP range (`ip`)',
    cidr: 'CIDR network (`cidr`)',
    'ip-range': 'IP address range (`from` / `to`)',
    weekday: 'Weekdays (`days`, UTC)',
}

export const GRANT_CONDITION_HINT: Readonly<
    Record<GrantConditionKind, string>
> = {
    owner: 'The owner account id, sent as `ownerId`; the grant only applies to that owner.',
    environment:
        'The environment kind, sent as `kind`, such as staging or production. The preview evaluates it against the environment kind request fact above; when that fact is missing the server refuses rather than allowing.',
    time: '`notBefore` / `notAfter` ISO timestamps; either may be blank. The evaluator applies both.',
    ip: 'Sent as `ip`. The preview evaluates it against the request IP fact above; when that fact is missing the server refuses rather than allowing.',
    cidr: 'Sent as `cidr`, a canonical IPv4/IPv6 network with prefix length and zero host bits. Evaluated against the request IP fact; when that fact is missing the server refuses rather than allowing.',
    'ip-range':
        'Sent as `from` / `to`, same-family inclusive IPv4/IPv6 addresses. Evaluated against the request IP fact; when that fact is missing the server refuses rather than allowing.',
    weekday:
        'Sent as `days`, a non-empty list of unique weekday numbers in UTC (0 = Sunday … 6 = Saturday). Evaluated against the request clock; when that fact is missing the server refuses rather than allowing.',
}
