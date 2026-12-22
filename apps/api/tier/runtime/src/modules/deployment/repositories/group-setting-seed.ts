/**
 * Pure runtime seed resolution for group settings and their narrowing rows.
 *
 * The seed applies every allow on the service's group lineage (unscoped allows and the ones
 * matching the target environment kind intersect), picks the enforced / nearest permitted
 * candidate, and omits any stored value the final allow excludes instead of shipping it to the
 * deployment. Service rows still override non-enforced group values, and an enforced group value
 * wins over the service; a service value outside the allowed set is omitted and reported.
 */

export type GroupSettingSeedRow = {
    readonly groupId: string
    readonly key: string
    readonly value: unknown
    readonly enforced: boolean
    readonly envKind: string | null
}

export type GroupSettingAllowSeedRow = {
    readonly groupId: string
    readonly key: string
    readonly allow: unknown
    readonly envKind: string | null
}

export type ServiceSettingSeedRow = {
    readonly key: string
    readonly value: unknown
    readonly envKind: string | null
}

type SeedAllow =
    | { readonly kind: 'values'; readonly values: readonly string[] }
    | { readonly kind: 'range'; readonly min?: number; readonly max?: number }

type Constraint = {
    readonly values: readonly string[] | null
    readonly range: { readonly min?: number; readonly max?: number } | null
    readonly empty: boolean
}

export type ExcludedSeedSetting = {
    /** Null when the excluded value came from the service's own settings. */
    readonly groupId: string | null
    readonly key: string
    readonly value: unknown
    readonly envKind: string | null
    readonly reason: 'not-allowed' | 'empty-allow'
}

function parseAllow(raw: unknown): SeedAllow | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
        return null
    const record = raw as Record<string, unknown>
    if (record.kind === 'values') {
        if (
            !Array.isArray(record.values) ||
            record.values.length === 0 ||
            !record.values.every((value) => typeof value === 'string')
        )
            return null
        return { kind: 'values', values: [...record.values] }
    }
    if (record.kind === 'range') {
        const min = record.min
        const max = record.max
        if (min === undefined && max === undefined) return null
        if (
            (min !== undefined &&
                (typeof min !== 'number' || !Number.isFinite(min))) ||
            (max !== undefined &&
                (typeof max !== 'number' || !Number.isFinite(max)))
        )
            return null
        if (typeof min === 'number' && typeof max === 'number' && min > max)
            return { kind: 'range', min, max }
        return {
            kind: 'range',
            ...(typeof min === 'number' ? { min } : {}),
            ...(typeof max === 'number' ? { max } : {}),
        }
    }
    return null
}

function durationMinutes(value: string): number | null {
    const match = /^(\d+)([mhd])$/.exec(value)
    if (match === null) return null
    const unit = match[2]
    return Number(match[1]) * (unit === 'm' ? 1 : unit === 'h' ? 60 : 1440)
}

function matches(constraint: Constraint, value: unknown): boolean {
    if (constraint.empty) return false
    if (constraint.values !== null) {
        if (typeof value === 'string') {
            if (!constraint.values.includes(value)) return false
        } else if (typeof value === 'boolean' || typeof value === 'number') {
            if (!constraint.values.includes(String(value))) return false
        } else if (
            Array.isArray(value) &&
            value.every((entry) => typeof entry === 'string')
        ) {
            if (
                !(value as string[]).every((entry) =>
                    constraint.values!.includes(entry)
                )
            )
                return false
        } else {
            return false
        }
    }
    if (constraint.range !== null) {
        const numeric =
            typeof value === 'number'
                ? Number.isFinite(value)
                    ? value
                    : null
                : typeof value === 'string'
                  ? durationMinutes(value)
                  : null
        if (numeric === null) return false
        if (
            constraint.range.min !== undefined &&
            numeric < constraint.range.min
        )
            return false
        if (
            constraint.range.max !== undefined &&
            numeric > constraint.range.max
        )
            return false
    }
    return true
}

function constraintOf(
    lineage: readonly string[],
    allows: readonly GroupSettingAllowSeedRow[],
    key: string,
    envKind: string | null
): Constraint {
    let values: string[] | null = null
    let min: number | undefined
    let max: number | undefined
    let hasRange = false
    for (const groupId of lineage) {
        for (const row of allows) {
            if (row.groupId !== groupId || row.key !== key) continue
            if (
                row.envKind !== null &&
                (envKind === null || row.envKind !== envKind)
            )
                continue
            const allow = parseAllow(row.allow)
            if (allow === null) continue
            if (allow.kind === 'values') {
                values =
                    values === null
                        ? [...allow.values]
                        : values.filter((entry) => allow.values.includes(entry))
            } else {
                hasRange = true
                if (allow.min !== undefined)
                    min =
                        min === undefined ? allow.min : Math.max(min, allow.min)
                if (allow.max !== undefined)
                    max =
                        max === undefined ? allow.max : Math.min(max, allow.max)
            }
        }
    }
    const range = hasRange
        ? {
              ...(min === undefined ? {} : { min }),
              ...(max === undefined ? {} : { max }),
          }
        : null
    return {
        values,
        range,
        empty:
            (values !== null && values.length === 0) ||
            (range !== null &&
                range.min !== undefined &&
                range.max !== undefined &&
                range.min > range.max),
    }
}

function inScope(
    row: { readonly envKind: string | null },
    envKind: string | null
): boolean {
    return row.envKind === null || (envKind !== null && row.envKind === envKind)
}

function rankRows<T extends { readonly envKind: string | null }>(
    rows: readonly T[],
    envKind: string | null,
    compareDepth: (left: T, right: T) => number
): T[] {
    const scoped = (row: T): number =>
        row.envKind !== null && row.envKind === envKind ? 1 : 0
    return [...rows].sort(
        (left, right) =>
            compareDepth(left, right) || scoped(right) - scoped(left)
    )
}

function scopedFirst<T extends { readonly envKind: string | null }>(
    rows: readonly T[],
    envKind: string | null
): T[] {
    return rankRows(rows, envKind, () => 0)
}

export function resolveGroupSettingSeed(input: {
    readonly lineage: readonly string[]
    readonly groupRows: readonly GroupSettingSeedRow[]
    readonly allowRows: readonly GroupSettingAllowSeedRow[]
    readonly serviceRows?: readonly ServiceSettingSeedRow[]
    readonly envKind: string | null
}): { settings: Record<string, unknown>; excluded: ExcludedSeedSetting[] } {
    const lineage = [...input.lineage]
    const depth = new Map(lineage.map((groupId, index) => [groupId, index]))
    const envKind = input.envKind
    const groupRows = input.groupRows.filter(
        (row) => depth.has(row.groupId) && inScope(row, envKind)
    )
    const serviceRows = (input.serviceRows ?? []).filter((row) =>
        inScope(row, envKind)
    )
    const settings: Record<string, unknown> = {}
    const excluded: ExcludedSeedSetting[] = []
    const keys = new Set<string>([
        ...groupRows.map((row) => row.key),
        ...serviceRows.map((row) => row.key),
    ])

    const enforcedKeys = new Set(
        groupRows.filter((row) => row.enforced).map((row) => row.key)
    )

    for (const key of keys) {
        const constraint = constraintOf(lineage, input.allowRows, key, envKind)
        const rows = groupRows.filter((row) => row.key === key)
        const enforcedKeysOnKey = enforcedKeys.has(key)
        const recordExcluded = (
            row: {
                readonly groupId: string | null
                readonly value: unknown
                readonly envKind: string | null
            },
            forcedReason?: 'not-allowed' | 'empty-allow'
        ) => {
            excluded.push({
                groupId: row.groupId,
                key,
                value: row.value,
                envKind: row.envKind,
                reason:
                    forcedReason ??
                    (constraint.empty ? 'empty-allow' : 'not-allowed'),
            })
        }
        for (const row of rows) {
            if (!matches(constraint, row.value)) recordExcluded(row)
        }
        const forced = rankRows(
            rows.filter((row) => row.enforced),
            envKind,
            (left, right) =>
                (depth.get(left.groupId) ?? 0) - (depth.get(right.groupId) ?? 0)
        )
        const nearest = rankRows(
            rows.filter((row) => !row.enforced),
            envKind,
            (left, right) =>
                (depth.get(right.groupId) ?? 0) - (depth.get(left.groupId) ?? 0)
        )
        const ordered = [...forced, ...nearest]
        let chosen: GroupSettingSeedRow | undefined
        for (const row of ordered) {
            if (matches(constraint, row.value)) {
                chosen = row
                break
            }
        }
        if (chosen !== undefined) settings[key] = chosen.value

        const serviceCandidates = scopedFirst(serviceRows, envKind).filter(
            (row) => row.key === key
        )
        for (const row of serviceCandidates) {
            if (!matches(constraint, row.value)) {
                if (!enforcedKeysOnKey)
                    recordExcluded({ ...row, groupId: null }, 'not-allowed')
                continue
            }
            if (enforcedKeysOnKey) continue
            if (chosen === undefined || !chosen.enforced) {
                // A permitted service value is more specific than a group default.
                settings[key] = row.value
            }
        }
    }
    const uniqueExcluded = [
        ...new Map(
            excluded.map((entry) => [
                `${entry.groupId ?? 'service'}|${entry.key}|${String(entry.value)}|${entry.envKind ?? '*'}`,
                entry,
            ])
        ).values(),
    ]
    return { settings, excluded: uniqueExcluded }
}
