/**
 * Pure helpers for the Access polish screens: who did it, audit filters and exports, access
 * review, key expiry, plain-language role descriptions. No React, so they have a spec.
 */

import { AccessUsersUserId } from '@/routes'

const DAY_MS = 24 * 60 * 60 * 1000

// ── Actor resolution ─────────────────────────────────────────────────────────

export interface DirectoryUser {
    id: string
    name: string
    email: string
}

export type ActorDirectory = ReadonlyMap<string, DirectoryUser>

export function buildDirectory(
    users: readonly DirectoryUser[]
): ActorDirectory {
    return new Map(users.map((user) => [user.id, user]))
}

export interface ActorInput {
    kind: 'user' | 'mesh-member' | 'system' | 'none'
    id: string | null
    label: string
}

export interface ActorView {
    /** What to show: a name when the id resolves, otherwise what the log recorded. */
    label: string
    email: string | null
    /** `false` when the id is a person that the people list could not name. */
    known: boolean
    /** The person's page, when there is one. */
    href: string | null
}

export function resolveActor(
    actor: ActorInput,
    directory: ActorDirectory
): ActorView {
    if (actor.kind === 'user' && actor.id !== null) {
        const user = directory.get(actor.id)
        if (user !== undefined) {
            return {
                label: user.name,
                email: user.email,
                known: true,
                href: AccessUsersUserId({ userId: actor.id }),
            }
        }
        return { label: actor.label, email: null, known: false, href: null }
    }
    return { label: actor.label, email: null, known: true, href: null }
}

/** A target id is usually a person; name it when it is one. `null` for no target. */
export function resolveTarget(
    targetId: string | null,
    directory: ActorDirectory
): ActorView | null {
    if (targetId === null) return null
    const user = directory.get(targetId)
    if (user === undefined) {
        return { label: targetId, email: null, known: false, href: null }
    }
    return {
        label: user.name,
        email: user.email,
        known: true,
        href: AccessUsersUserId({ userId: targetId }),
    }
}

// ── Audit filters ────────────────────────────────────────────────────────────

export const ACTION_GROUPS = [
    'all',
    'sign-in',
    'created',
    'changed',
    'removed',
    'other',
] as const
export type ActionGroup = (typeof ACTION_GROUPS)[number]

export const RESOURCE_TYPES = [
    'all',
    'people',
    'roles',
    'invitations',
    'keys',
    'sessions',
    'other',
] as const
export type ResourceType = (typeof RESOURCE_TYPES)[number]

export const OUTCOMES = ['all', 'success', 'refused'] as const
export type Outcome = (typeof OUTCOMES)[number]

export const RANGES = ['any', 'today', '7d', '30d', 'custom'] as const
export type RangePreset = (typeof RANGES)[number]

export const ACTION_GROUP_LABEL: Readonly<Record<ActionGroup, string>> = {
    all: 'Any kind',
    'sign-in': 'Sign-ins',
    created: 'Created',
    changed: 'Changed',
    removed: 'Removed or revoked',
    other: 'Other',
}

export const RESOURCE_LABEL: Readonly<Record<ResourceType, string>> = {
    all: 'Any resource',
    people: 'People',
    roles: 'Roles',
    invitations: 'Invitations',
    keys: 'API keys',
    sessions: 'Sessions',
    other: 'Other',
}

/** The verb family of an action name ("role-change" is `changed`). Heuristic on the name. */
export function actionGroupOf(action: string): Exclude<ActionGroup, 'all'> {
    const name = action.toLowerCase()
    if (/(login|log-in|sign-?in|sign-?out|logout|passkey|auth)/.test(name)) {
        return 'sign-in'
    }
    if (/(delete|remove|revoke|disable)/.test(name)) return 'removed'
    if (/(create|issue|invite|mint|add|accept)/.test(name)) return 'created'
    if (/(change|update|set|suspen|reinstate|rotate|edit|reset)/.test(name)) {
        return 'changed'
    }
    return 'other'
}

/** The noun family of an action name ("invitation-create" is `invitations`). */
export function resourceOf(action: string): Exclude<ResourceType, 'all'> {
    const name = action.toLowerCase()
    if (name.includes('invit')) return 'invitations'
    if (name.includes('role')) return 'roles'
    if (/(api-?key|apikey|key)/.test(name)) return 'keys'
    if (name.includes('session')) return 'sessions'
    if (/(user|account|person|password|suspen|login|sign)/.test(name)) {
        return 'people'
    }
    return 'other'
}

export interface TimeBounds {
    from: number | null
    to: number | null
}

function startOfDay(date: Date): number {
    return new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate()
    ).getTime()
}

/** `YYYY-MM-DD` read as a local calendar day, or `null`. */
function parseDay(day: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
    if (match === null) return null
    const date = new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3])
    )
    return Number.isNaN(date.getTime()) ? null : date
}

/** The window a preset (or a custom pair of days, both inclusive) selects. */
export function rangeBounds(
    preset: RangePreset,
    now: Date,
    from = '',
    to = ''
): TimeBounds {
    if (preset === 'any') return { from: null, to: null }
    if (preset === 'today') return { from: startOfDay(now), to: null }
    if (preset === '7d') return { from: now.getTime() - 7 * DAY_MS, to: null }
    if (preset === '30d') return { from: now.getTime() - 30 * DAY_MS, to: null }
    const start = parseDay(from)
    const end = parseDay(to)
    return {
        from: start === null ? null : startOfDay(start),
        to: end === null ? null : startOfDay(end) + DAY_MS - 1,
    }
}

export interface AuditRowLike {
    action: string
    result: 'success' | 'refused'
    createdAt: string
}

export interface ViewFilters {
    group: ActionGroup
    resource: ResourceType
    outcome: Outcome
    bounds: TimeBounds
}

/** The filters the log service cannot apply: they narrow the rows already loaded. */
export function filterAudit<T extends AuditRowLike>(
    rows: readonly T[],
    filters: ViewFilters
): T[] {
    return rows.filter((row) => {
        if (
            filters.group !== 'all' &&
            actionGroupOf(row.action) !== filters.group
        ) {
            return false
        }
        if (
            filters.resource !== 'all' &&
            resourceOf(row.action) !== filters.resource
        ) {
            return false
        }
        if (filters.outcome !== 'all' && row.result !== filters.outcome) {
            return false
        }
        const at = Date.parse(row.createdAt)
        if (filters.bounds.from !== null && !(at >= filters.bounds.from))
            return false
        if (filters.bounds.to !== null && !(at <= filters.bounds.to))
            return false
        return true
    })
}

/** True when any of the loaded-rows-only filters is set. */
export function hasViewFilters(filters: ViewFilters): boolean {
    return (
        filters.group !== 'all' ||
        filters.resource !== 'all' ||
        filters.outcome !== 'all' ||
        filters.bounds.from !== null ||
        filters.bounds.to !== null
    )
}

// ── Saved filters ────────────────────────────────────────────────────────────

export interface SavedFilterValues {
    action: string
    actorId: string
    targetId: string
    group: ActionGroup
    resource: ResourceType
    outcome: Outcome
    range: RangePreset
    from: string
    to: string
}

export interface SavedFilter {
    name: string
    values: SavedFilterValues
}

function oneOf<V extends string>(
    values: readonly V[],
    candidate: unknown,
    fallback: V
): V {
    return values.find((value) => value === candidate) ?? fallback
}

function text(candidate: unknown): string {
    return typeof candidate === 'string' ? candidate : ''
}

/** Reads saved filters back from storage; anything malformed is dropped, never thrown. */
export function parseSavedFilters(raw: string | null): SavedFilter[] {
    if (raw === null) return []
    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        return []
    }
    if (!Array.isArray(parsed)) return []
    const out: SavedFilter[] = []
    for (const item of parsed as unknown[]) {
        if (typeof item !== 'object' || item === null) continue
        const record = item as Record<string, unknown>
        const name = text(record.name).trim()
        const values = record.values
        if (name === '' || typeof values !== 'object' || values === null)
            continue
        const v = values as Record<string, unknown>
        out.push({
            name,
            values: {
                action: text(v.action),
                actorId: text(v.actorId),
                targetId: text(v.targetId),
                group: oneOf(ACTION_GROUPS, v.group, 'all'),
                resource: oneOf(RESOURCE_TYPES, v.resource, 'all'),
                outcome: oneOf(OUTCOMES, v.outcome, 'all'),
                range: oneOf(RANGES, v.range, 'any'),
                from: text(v.from),
                to: text(v.to),
            },
        })
    }
    return out
}

/** Adds or replaces a saved filter by name (case-insensitive), keeping at most 12. */
export function upsertSavedFilter(
    list: readonly SavedFilter[],
    next: SavedFilter
): SavedFilter[] {
    const key = next.name.trim().toLowerCase()
    return [
        ...list.filter((entry) => entry.name.toLowerCase() !== key),
        { ...next, name: next.name.trim() },
    ].slice(-12)
}

// ── Audit export ─────────────────────────────────────────────────────────────

export interface AuditExportRow {
    id: number
    action: string
    sentence: string
    actor: ActorInput
    targetId: string | null
    result: 'success' | 'refused'
    ip: string | null
    userAgent: string | null
    detail: readonly { key: string; value: string | null; redacted: boolean }[]
    createdAt: string
}

/**
 * One CSV cell. Quotes when needed, and a leading `=`, `+`, `-` or `@` gets a quote mark in front
 * so a spreadsheet reads the cell as text, not as a formula.
 */
export function csvCell(value: string | number | null): string {
    if (value === null) return ''
    let cell = String(value)
    if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`
    return /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell
}

const CSV_HEADER = [
    'id',
    'when',
    'action',
    'event',
    'actor',
    'actor_id',
    'target',
    'result',
    'ip',
    'client',
    'detail',
] as const

function visibleDetail(row: AuditExportRow): Record<string, string | null> {
    const out: Record<string, string | null> = {}
    for (const entry of row.detail) {
        out[entry.key] = entry.redacted ? '[hidden]' : entry.value
    }
    return out
}

/** The rows as CSV. Hidden detail stays hidden. Resolved names replace raw actor labels. */
export function auditToCsv(
    rows: readonly AuditExportRow[],
    directory: ActorDirectory
): string {
    const lines = [CSV_HEADER.join(',')]
    for (const row of rows) {
        const actor = resolveActor(row.actor, directory)
        const target = resolveTarget(row.targetId, directory)
        const detail = visibleDetail(row)
        lines.push(
            [
                row.id,
                row.createdAt,
                row.action,
                row.sentence,
                actor.label,
                row.actor.id,
                target === null ? null : target.label,
                row.result,
                row.ip,
                row.userAgent,
                Object.keys(detail).length === 0
                    ? null
                    : JSON.stringify(detail),
            ]
                .map(csvCell)
                .join(',')
        )
    }
    return `${lines.join('\n')}\n`
}

/** The rows as pretty JSON, with names resolved and hidden detail kept hidden. */
export function auditToJson(
    rows: readonly AuditExportRow[],
    directory: ActorDirectory
): string {
    const out = rows.map((row) => {
        const actor = resolveActor(row.actor, directory)
        const target = resolveTarget(row.targetId, directory)
        return {
            id: row.id,
            when: row.createdAt,
            action: row.action,
            event: row.sentence,
            actor: {
                kind: row.actor.kind,
                id: row.actor.id,
                name: actor.label,
                email: actor.email,
            },
            target:
                row.targetId === null
                    ? null
                    : {
                          id: row.targetId,
                          name: target === null ? null : target.label,
                      },
            result: row.result,
            ip: row.ip,
            client: row.userAgent,
            detail: visibleDetail(row),
        }
    })
    return `${JSON.stringify(out, null, 2)}\n`
}

/** `audit-2026-11-20.json`. */
export function exportFilename(now: Date, extension: 'csv' | 'json'): string {
    return `audit-${now.toISOString().slice(0, 10)}.${extension}`
}

// ── Access review ────────────────────────────────────────────────────────────

export type ReviewDecision = 'keep' | 'revoke' | 'flag'

/** The facts the progress bar needs; both the contract item and a stored row fit. */
export interface ReviewCountedItem {
    decision: ReviewDecision | null
    appliedAt: string | null
    applyError: string | null
}

export interface ReviewProgress {
    total: number
    decided: number
    keep: number
    revoke: number
    flag: number
    undecided: number
    /** Revokes the server confirmed. */
    applied: number
    /** Revokes that failed and may be retried. */
    failed: number
    /** Decided share, 0–100; `0` for an empty campaign (never NaN). */
    percent: number
}

/** Real counters over real items. A failed revoke is not counted as applied. */
export function reviewProgress(
    items: readonly ReviewCountedItem[]
): ReviewProgress {
    let keep = 0
    let revoke = 0
    let flag = 0
    let applied = 0
    let failed = 0
    for (const item of items) {
        if (item.decision === 'keep') keep += 1
        else if (item.decision === 'revoke') {
            revoke += 1
            if (item.appliedAt !== null) applied += 1
            else if (item.applyError !== null) failed += 1
        } else if (item.decision === 'flag') flag += 1
    }
    const decided = keep + revoke + flag
    return {
        total: items.length,
        decided,
        keep,
        revoke,
        flag,
        undecided: items.length - decided,
        applied,
        failed,
        percent:
            items.length === 0 ? 0 : Math.round((decided / items.length) * 100),
    }
}

/** A deadline passed while the campaign was still draft or active. */
export function reviewOverdue(
    dueAt: string | null,
    status: string,
    now: Date
): boolean {
    if (dueAt === null) return false
    if (status !== 'draft' && status !== 'active') return false
    const at = Date.parse(dueAt)
    return !Number.isNaN(at) && at < now.getTime()
}

const RECURRENCE_LABELS: Readonly<Record<string, string>> = {
    none: 'One-off',
    monthly: 'Every month',
    quarterly: 'Every quarter',
    annual: 'Every year',
}

export function recurrenceLabel(recurrence: string): string {
    return RECURRENCE_LABELS[recurrence] ?? recurrence
}

const SCOPE_LABELS: Readonly<Record<string, string>> = {
    organization: 'Whole organization',
    platform: 'Platform',
    project: 'Project',
    group: 'Group',
    environment: 'Environment',
    service: 'Service',
}

/** The grant in words: role plus where it applies. */
export function reviewGrantLabel(item: {
    grantKind: string
    grantSnapshot: {
        scope: string | null
        scopeId: string | null
        kind?: string | undefined
        groupName?: string | null | undefined
    }
    grantRef: { scopeId: string | null }
}): string {
    const kind = item.grantSnapshot.kind ?? item.grantKind
    // A platform role is held via `user.role`, not a revocable grant row.
    if (item.grantKind === 'platform_role' || kind === 'platform_role') {
        return 'Platform role'
    }
    const id = item.grantSnapshot.scopeId ?? item.grantRef.scopeId
    if (item.grantKind === 'group_grant' || kind === 'group_grant') {
        const groupName = (item.grantSnapshot.groupName ?? '').trim()
        if (groupName !== '') return `Group ${groupName}`
        return id === null ? 'Group' : `Group ${id}`
    }
    if (
        item.grantKind === 'project_collaborator' ||
        kind === 'project_collaborator'
    ) {
        return id === null
            ? 'Project collaborator'
            : `Project collaborator · ${id}`
    }
    const scope = item.grantSnapshot.scope ?? item.grantKind
    const label = SCOPE_LABELS[scope] ?? scope
    return id === null || scope === 'organization' || scope === 'platform'
        ? label
        : `${label} ${id}`
}

/** Synthetic ids such as `role:owner` name a role, not a real account; never link them. */
export function isRealSubjectUserId(subjectUserId: string): boolean {
    return subjectUserId.trim() !== '' && !subjectUserId.startsWith('role:')
}

export interface ReviewerDirectoryEntry {
    id: string
    name: string
    email: string | null
    role: string | null
    roleLabel: string | null
}

export interface ResolvedReviewer {
    id: string
    /** Directory name, or the raw id when the directory could not name them. */
    name: string
    email: string | null
    role: string | null
    roleLabel: string | null
    known: boolean
}

/** Assigned reviewer ids in assignment order, resolved against the organization directory. */
export function reviewersOf(
    reviewerUserIds: readonly string[],
    reviewers: readonly ReviewerDirectoryEntry[]
): ResolvedReviewer[] {
    const byId = new Map(reviewers.map((entry) => [entry.id, entry]))
    return reviewerUserIds.map((id) => {
        const entry = byId.get(id)
        if (entry === undefined) {
            return {
                id,
                name: id,
                email: null,
                role: null,
                roleLabel: null,
                known: false,
            }
        }
        return {
            id: entry.id,
            name: entry.name,
            email: entry.email,
            role: entry.role,
            roleLabel: entry.roleLabel ?? entry.role,
            known: true,
        }
    })
}

/** One reviewer in words: name, email and role; a raw id is explicitly marked unknown. */
export function reviewerLabel(reviewer: ResolvedReviewer): string {
    if (!reviewer.known) return `${reviewer.name} (unknown)`
    const parts = [reviewer.name]
    if (reviewer.email !== null && reviewer.email !== '') {
        parts.push(reviewer.email)
    }
    const role = reviewer.roleLabel ?? reviewer.role ?? ''
    if (role !== '') parts.push(role)
    return parts.join(' · ')
}

/** Assigned reviewers in one line for the campaign header, or a sentence when none are set. */
export function reviewersLabel(
    reviewerUserIds: readonly string[],
    reviewers: readonly ReviewerDirectoryEntry[]
): string {
    const resolved = reviewersOf(reviewerUserIds, reviewers)
    if (resolved.length === 0) return 'No reviewers assigned'
    return resolved.map(reviewerLabel).join('; ')
}

/**
 * When the holder was last recorded active, in words.
 *
 * `null` means the audit store has no event for them — that is not proof they were
 * never active, so the words say exactly that.
 */
export function reviewLastUsedLabel(lastUsedAt: string | null): string {
    return lastUsedAt ?? 'No recorded activity'
}

/** The campaign's scope in words, with the project id or role name when it has one. */
export function reviewCampaignScope(
    scope: string,
    projectId: string | null,
    roleName?: string | null
): string {
    if (scope === 'project') {
        return projectId === null ? 'Project' : `Project ${projectId}`
    }
    if (scope === 'role') {
        return roleName === null ||
            roleName === undefined ||
            roleName.trim() === ''
            ? 'Role'
            : `Role ${roleName}`
    }
    return 'Whole organization'
}

export function reviewStatusLabel(status: string): string {
    switch (status) {
        case 'draft':
            return 'Draft'
        case 'active':
            return 'Active'
        case 'completed':
            return 'Completed'
        case 'cancelled':
            return 'Cancelled'
        default:
            return status
    }
}
// ── API keys ─────────────────────────────────────────────────────────────────

export const EXPIRING_SOON_DAYS = 14

/** Whole days until `expiresAt`, rounded up; negative once past; `null` for no expiry. */
export function daysUntil(expiresAt: string | null, now: Date): number | null {
    if (expiresAt === null) return null
    const at = Date.parse(expiresAt)
    if (Number.isNaN(at)) return null
    return Math.ceil((at - now.getTime()) / DAY_MS)
}

/** Active keys that stop working within `withinDays`. Soonest first. */
export function expiringSoon<
    K extends { id: string; state: string; expiresAt: string | null },
>(keys: readonly K[], now: Date, withinDays = EXPIRING_SOON_DAYS): K[] {
    return keys
        .filter((key) => {
            if (key.state !== 'active') return false
            const days = daysUntil(key.expiresAt, now)
            return days !== null && days >= 0 && days <= withinDays
        })
        .sort(
            (a, b) =>
                (daysUntil(a.expiresAt, now) ?? 0) -
                (daysUntil(b.expiresAt, now) ?? 0)
        )
}

export type ExpiryPreset = '30' | '90' | '365' | 'never'

export interface ExpiryChoice {
    value: ExpiryPreset
    label: string
    /** Days sent to the service. */
    days: number
    /** `true` when the choice asked for more than the service allows and was capped. */
    capped: boolean
}

/**
 * The presets offered when minting a key. The service caps a key's life at `maxDays` and has no
 * "never", so "Never expires" sends the cap and says so (`capped`).
 */
export function expiryPresets(maxDays: number): ExpiryChoice[] {
    const fixed: { value: ExpiryPreset; days: number }[] = [
        { value: '30', days: 30 },
        { value: '90', days: 90 },
        { value: '365', days: 365 },
    ]
    return [
        ...fixed
            .filter((entry) => entry.days <= maxDays)
            .map((entry) => ({
                value: entry.value,
                label: `${String(entry.days)} days`,
                days: entry.days,
                capped: false,
            })),
        { value: 'never', label: 'Never', days: maxDays, capped: true },
    ]
}

// ── Roles in plain words ─────────────────────────────────────────────────────

/** What a project role lets a person do, as sentences a non-expert can read. */
export function describeRole(role: string): string[] {
    switch (role) {
        case 'owner':
            return [
                'Can do everything on the project, including settings and billing-level changes.',
                'Can invite and remove people and change their roles.',
                'Is the only role that can transfer or delete the project.',
            ]
        case 'maintainer':
            return [
                'Can deploy, roll back and configure every service.',
                'Can read and change variables and secrets.',
                'Can invite people, but cannot change project settings or delete the project.',
            ]
        case 'deployer':
            return [
                'Can deploy and roll back services.',
                'Can read logs and release history.',
                'Cannot change configuration, variables or who is on the project.',
            ]
        case 'member':
            return [
                'Can see services, releases and logs.',
                'Cannot deploy, change anything or see secret values.',
            ]
        default:
            return [
                `The role ${role} is not one of the standard project roles, so what it allows is not described here.`,
            ]
    }
}
