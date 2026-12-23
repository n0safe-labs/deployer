/**
 * Pure schema-compatibility rules for I06 Feature 3.
 *
 * No Nest, Drizzle or Effect imports: every decision is a value-in/value-out
 * function so the service, contract tests and the root scripts can share the
 * same truth. Missing or unparseable state is never healthy.
 */

export const SCHEMA_BEHIND = 'SCHEMA_BEHIND' as const
export const SCHEMA_AHEAD = 'SCHEMA_AHEAD' as const
export const SCHEMA_INCOMPATIBLE = 'SCHEMA_INCOMPATIBLE' as const
export const SCHEMA_STATE_UNKNOWN = 'SCHEMA_STATE_UNKNOWN' as const

export type SchemaCompatibilityRefusalCode =
    | typeof SCHEMA_BEHIND
    | typeof SCHEMA_AHEAD
    | typeof SCHEMA_INCOMPATIBLE
    | typeof SCHEMA_STATE_UNKNOWN

export const MIGRATION_COMPATIBILITY_MANUAL_PATH =
    'docs/feature-wave/I06-integration.md#migration-compatibility'
export const CLUSTER_MIGRATION_STATE_DEPENDENCY = 'cluster-migration-state'
export const SCHEMA_VERSION_WRITER_DEPENDENCY = 'schema-version-writer'

export type SchemaCompatibilityInput = {
    readonly localSchemaVersion: string
    readonly clusterSchemaVersion?: string | null | undefined
    readonly appVersion: string
    readonly requiredAppVersion?: string | null | undefined
    readonly targetSchemaVersion?: string | null | undefined
    readonly mode: 'join' | 'readiness' | 'upgrade'
    readonly allowNMinusOne?: boolean | undefined
    readonly previousSchemaVersion?: string | null | undefined
    /** Upgrade releases; when absent `appVersion`/`requiredAppVersion` form the pair. */
    readonly currentVersion?: string | undefined
    readonly targetVersion?: string | undefined
}

export type CompatibilityVerdict =
    | { readonly compatible: true }
    | {
          readonly compatible: false
          readonly code: SchemaCompatibilityRefusalCode
          readonly reason: string
          readonly dependency?: string
          readonly manualPath?: string
      }

export type CompatibilityMatrixNode = {
    readonly nodeId: string
    readonly schemaVersion: string
    readonly appVersion: string
}

export type CompatibilityMatrixClusterState = {
    readonly clusterSchemaVersion: string
    readonly requiredAppVersion: string
}

export type CompatibilityMatrixInput = {
    readonly clusterState: CompatibilityMatrixClusterState | null | undefined
    readonly nodes: readonly CompatibilityMatrixNode[]
    readonly previousSchemaVersion?: string | null | undefined
    readonly allowNMinusOne?: boolean | undefined
}

export type CompatibilityMatrixRow = {
    readonly nodeId: string
    readonly schemaVersion: string
    readonly appVersion: string
    readonly status: 'compatible' | 'SCHEMA_BEHIND' | 'SCHEMA_AHEAD' | 'unknown'
    readonly code?: SchemaCompatibilityRefusalCode
    readonly reason?: string
}

export type CompatibilityMatrixResult =
    | {
          readonly available: true
          readonly clusterSchemaVersion: string
          readonly requiredAppVersion: string
          readonly nMinusOne: {
              readonly allowed: boolean
              readonly previousSchemaVersion: string | null
          }
          readonly rows: CompatibilityMatrixRow[]
      }
    | {
          readonly available: false
          readonly reason: string
          readonly dependency: string
          readonly manualPath: string
      }

const MIGRATION_PREFIX =
    /^([0-9]{4})([0-9]{2})([0-9]{2})([0-9]{2})([0-9]{2})([0-9]{2})_/
const MAX_DATE_MS = 8_640_000_000_000_000

function isLeapYear(year: number): boolean {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

function daysInMonth(year: number, month: number): number {
    if (month === 2) return isLeapYear(year) ? 29 : 28
    if (month === 4 || month === 6 || month === 9 || month === 11) return 30
    return 31
}

/**
 * Strict migration folder id parser: exactly 14 ASCII digits followed by `_`,
 * and the digits must form a real UTC calendar timestamp (YYYYMMDDHHMMSS).
 */
export function parseMigrationVersion(
    value: string
): { readonly timestamp: number; readonly raw: string } | null {
    if (typeof value !== 'string') return null
    const raw = value.trim()
    const match = MIGRATION_PREFIX.exec(raw)
    if (match === null) return null
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const hour = Number(match[4])
    const minute = Number(match[5])
    const second = Number(match[6])
    if (
        year < 1 ||
        year > 9999 ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > daysInMonth(year, month) ||
        hour < 0 ||
        hour > 23 ||
        minute < 0 ||
        minute > 59 ||
        second < 0 ||
        second > 59
    ) {
        return null
    }
    const date = new Date(0)
    date.setUTCFullYear(year, month - 1, day)
    date.setUTCHours(hour, minute, second, 0)
    const timestamp = date.getTime()
    if (!Number.isFinite(timestamp) || Math.abs(timestamp) > MAX_DATE_MS) {
        return null
    }
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day ||
        date.getUTCHours() !== hour ||
        date.getUTCMinutes() !== minute ||
        date.getUTCSeconds() !== second
    ) {
        return null
    }
    return { timestamp, raw }
}

function parseSemverLoose(value: string): {
    readonly major: number
    readonly minor: number
    readonly patch: number
} | null {
    if (typeof value !== 'string') return null
    const raw = value.trim()
    if (raw.length === 0) return null
    const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/i.exec(raw)
    if (match === null) return null
    const major = Number(match[1])
    const minor = match[2] === undefined ? 0 : Number(match[2])
    const patch = match[3] === undefined ? 0 : Number(match[3])
    if (
        !Number.isSafeInteger(major) ||
        !Number.isSafeInteger(minor) ||
        !Number.isSafeInteger(patch)
    ) {
        return null
    }
    return { major, minor, patch }
}

/**
 * Order two migration folder ids by their 14-digit timestamp prefix, then by
 * full name for a stable tie-break. Returns null when either value has no
 * parseable prefix (the caller must refuse, never treat it as equal).
 */
export function compareSchemaVersions(a: string, b: string): number | null {
    const left = parseMigrationVersion(a)
    const right = parseMigrationVersion(b)
    if (left === null || right === null) return null
    if (left.timestamp !== right.timestamp) {
        return left.timestamp < right.timestamp ? -1 : 1
    }
    if (left.raw === right.raw) return 0
    return left.raw < right.raw ? -1 : 1
}

/**
 * Loose semver comparator: accepts optional leading `v`, one to three numeric
 * components and ignores pre-release/build suffixes. Returns null on garbage.
 */
export function compareSemverLoose(a: string, b: string): number | null {
    const left = parseSemverLoose(a)
    const right = parseSemverLoose(b)
    if (left === null || right === null) return null
    if (left.major !== right.major) return left.major < right.major ? -1 : 1
    if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1
    if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1
    return 0
}

function fail(
    code: SchemaCompatibilityRefusalCode,
    reason: string,
    dependency?: string,
    manualPath?: string
): CompatibilityVerdict {
    return {
        compatible: false,
        code,
        reason,
        ...(dependency === undefined ? {} : { dependency }),
        ...(manualPath === undefined ? {} : { manualPath }),
    }
}

function evaluateClusterSkew(
    input: SchemaCompatibilityInput
): CompatibilityVerdict {
    const local = parseMigrationVersion(input.localSchemaVersion)
    if (local === null) {
        return fail(
            SCHEMA_INCOMPATIBLE,
            `Local schema version '${input.localSchemaVersion}' is missing a parseable 14-digit migration timestamp prefix.`,
            SCHEMA_VERSION_WRITER_DEPENDENCY,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    if (
        input.clusterSchemaVersion === undefined ||
        input.clusterSchemaVersion === null ||
        input.clusterSchemaVersion.trim().length === 0
    ) {
        return fail(
            SCHEMA_STATE_UNKNOWN,
            'Cluster migration state is unavailable; compatibility cannot be verified.',
            CLUSTER_MIGRATION_STATE_DEPENDENCY,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    const cluster = parseMigrationVersion(input.clusterSchemaVersion)
    if (cluster === null) {
        return fail(
            SCHEMA_STATE_UNKNOWN,
            `Cluster schema version '${input.clusterSchemaVersion}' is missing a parseable 14-digit migration timestamp prefix.`,
            CLUSTER_MIGRATION_STATE_DEPENDENCY,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    const required = input.requiredAppVersion?.trim()
    let appMeetsFloor = true
    if (required !== undefined && required.length > 0) {
        const cmp = compareSemverLoose(input.appVersion, required)
        if (cmp === null) {
            return fail(
                SCHEMA_INCOMPATIBLE,
                `Cannot compare app version '${input.appVersion}' with required app version '${required}'.`,
                undefined,
                MIGRATION_COMPATIBILITY_MANUAL_PATH
            )
        }
        appMeetsFloor = cmp >= 0
    }

    const schemaCmp = compareSchemaVersions(
        input.localSchemaVersion,
        input.clusterSchemaVersion
    )
    if (schemaCmp === null) {
        return fail(
            SCHEMA_INCOMPATIBLE,
            'Schema version comparison failed.',
            undefined,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    if (schemaCmp > 0) {
        return fail(
            SCHEMA_AHEAD,
            `Local schema version '${input.localSchemaVersion}' is ahead of cluster schema version '${input.clusterSchemaVersion}'.`,
            CLUSTER_MIGRATION_STATE_DEPENDENCY,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    if (schemaCmp < 0) {
        const isPrevious =
            input.previousSchemaVersion !== undefined &&
            input.previousSchemaVersion !== null &&
            compareSchemaVersions(
                input.localSchemaVersion,
                input.previousSchemaVersion
            ) === 0
        if (input.allowNMinusOne === true && isPrevious && appMeetsFloor) {
            return { compatible: true }
        }
        if (
            required !== undefined &&
            required.length > 0 &&
            !appMeetsFloor &&
            input.allowNMinusOne === true &&
            isPrevious
        ) {
            return fail(
                SCHEMA_BEHIND,
                `App version '${input.appVersion}' is below required app version '${required}'.`,
                undefined,
                MIGRATION_COMPATIBILITY_MANUAL_PATH
            )
        }
        return fail(
            SCHEMA_BEHIND,
            `Local schema version '${input.localSchemaVersion}' is behind cluster schema version '${input.clusterSchemaVersion}'.`,
            CLUSTER_MIGRATION_STATE_DEPENDENCY,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    if (!appMeetsFloor) {
        return fail(
            SCHEMA_BEHIND,
            `App version '${input.appVersion}' is below required app version '${required ?? ''}'.`,
            undefined,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    return { compatible: true }
}

function evaluateUpgrade(
    input: SchemaCompatibilityInput
): CompatibilityVerdict {
    const currentSchema = parseMigrationVersion(input.localSchemaVersion)
    if (currentSchema === null) {
        return fail(
            SCHEMA_INCOMPATIBLE,
            `Current schema version '${input.localSchemaVersion}' is missing a parseable 14-digit migration timestamp prefix.`,
            undefined,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    if (
        input.targetSchemaVersion === undefined ||
        input.targetSchemaVersion === null ||
        input.targetSchemaVersion.trim().length === 0
    ) {
        return fail(
            SCHEMA_INCOMPATIBLE,
            'Target schema version is required for an upgrade check.',
            undefined,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    const targetSchema = parseMigrationVersion(input.targetSchemaVersion)
    if (targetSchema === null) {
        return fail(
            SCHEMA_INCOMPATIBLE,
            `Target schema version '${input.targetSchemaVersion}' is missing a parseable 14-digit migration timestamp prefix.`,
            undefined,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    if (
        input.clusterSchemaVersion !== undefined &&
        input.clusterSchemaVersion !== null &&
        input.clusterSchemaVersion.trim().length > 0 &&
        parseMigrationVersion(input.clusterSchemaVersion) === null
    ) {
        return fail(
            SCHEMA_STATE_UNKNOWN,
            `Cluster schema version '${input.clusterSchemaVersion}' is missing a parseable 14-digit migration timestamp prefix.`,
            CLUSTER_MIGRATION_STATE_DEPENDENCY,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    const schemaCmp = compareSchemaVersions(
        input.targetSchemaVersion,
        input.localSchemaVersion
    )
    if (schemaCmp === null) {
        return fail(
            SCHEMA_INCOMPATIBLE,
            'Schema version comparison failed.',
            undefined,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }
    if (schemaCmp < 0) {
        return fail(
            SCHEMA_AHEAD,
            `Target schema version '${input.targetSchemaVersion}' is older than current schema version '${input.localSchemaVersion}'.`,
            undefined,
            MIGRATION_COMPATIBILITY_MANUAL_PATH
        )
    }

    const hasExplicitReleasePair =
        input.currentVersion !== undefined || input.targetVersion !== undefined
    let baselineVersion: string | undefined
    let targetVersion: string | undefined

    if (hasExplicitReleasePair) {
        if (
            input.currentVersion === undefined ||
            input.targetVersion === undefined
        ) {
            return fail(
                SCHEMA_INCOMPATIBLE,
                'Both currentVersion and targetVersion are required for an upgrade check.',
                undefined,
                MIGRATION_COMPATIBILITY_MANUAL_PATH
            )
        }
        baselineVersion = input.currentVersion
        targetVersion = input.targetVersion

        if (
            input.requiredAppVersion !== undefined &&
            input.requiredAppVersion !== null
        ) {
            const floorTarget = input.appVersion
            const cmp = compareSemverLoose(
                floorTarget,
                input.requiredAppVersion
            )
            if (cmp === null) {
                return fail(
                    SCHEMA_INCOMPATIBLE,
                    `Cannot compare app version '${floorTarget}' with required app version '${input.requiredAppVersion}'.`,
                    undefined,
                    MIGRATION_COMPATIBILITY_MANUAL_PATH
                )
            }
            if (cmp < 0) {
                return fail(
                    SCHEMA_BEHIND,
                    `App version '${floorTarget}' is below required app version '${input.requiredAppVersion}'.`,
                    undefined,
                    MIGRATION_COMPATIBILITY_MANUAL_PATH
                )
            }
        }
    } else if (
        input.requiredAppVersion !== undefined &&
        input.requiredAppVersion !== null
    ) {
        baselineVersion = input.requiredAppVersion
        targetVersion = input.appVersion
    }

    if (baselineVersion !== undefined && targetVersion !== undefined) {
        const baseline = parseSemverLoose(baselineVersion)
        const target = parseSemverLoose(targetVersion)
        if (baseline === null || target === null) {
            return fail(
                SCHEMA_INCOMPATIBLE,
                `Cannot compare upgrade versions '${baselineVersion}' -> '${targetVersion}'.`,
                undefined,
                MIGRATION_COMPATIBILITY_MANUAL_PATH
            )
        }
        const versionCmp = compareSemverLoose(targetVersion, baselineVersion)
        if (versionCmp === null || versionCmp < 0) {
            return fail(
                SCHEMA_INCOMPATIBLE,
                `Downgrade from '${baselineVersion}' to '${targetVersion}' is not allowed.`,
                undefined,
                MIGRATION_COMPATIBILITY_MANUAL_PATH
            )
        }
        if (baseline.major !== target.major) {
            return fail(
                SCHEMA_INCOMPATIBLE,
                `Major version change '${baselineVersion}' -> '${targetVersion}' is not compatible.`,
                undefined,
                MIGRATION_COMPATIBILITY_MANUAL_PATH
            )
        }
        if (target.minor - baseline.minor > 1) {
            return fail(
                SCHEMA_INCOMPATIBLE,
                `Minor version jump '${baselineVersion}' -> '${targetVersion}' exceeds the N-1 window (at most one minor).`,
                undefined,
                MIGRATION_COMPATIBILITY_MANUAL_PATH
            )
        }
    }

    return { compatible: true }
}

export function evaluateSchemaCompatibility(
    input: SchemaCompatibilityInput
): CompatibilityVerdict {
    if (input.mode === 'upgrade') return evaluateUpgrade(input)
    return evaluateClusterSkew(input)
}

export function buildCompatibilityMatrix(
    input: CompatibilityMatrixInput
): CompatibilityMatrixResult {
    const state = input.clusterState
    if (
        state === null ||
        state === undefined ||
        typeof state.clusterSchemaVersion !== 'string' ||
        state.clusterSchemaVersion.trim().length === 0
    ) {
        return {
            available: false,
            reason: 'cluster_migration_state_missing',
            dependency: CLUSTER_MIGRATION_STATE_DEPENDENCY,
            manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
        }
    }

    if (
        parseMigrationVersion(state.clusterSchemaVersion) === null ||
        typeof state.requiredAppVersion !== 'string' ||
        compareSemverLoose(
            state.requiredAppVersion,
            state.requiredAppVersion
        ) === null
    ) {
        return {
            available: false,
            reason: 'cluster_migration_state_invalid',
            dependency: CLUSTER_MIGRATION_STATE_DEPENDENCY,
            manualPath: MIGRATION_COMPATIBILITY_MANUAL_PATH,
        }
    }

    const allowNMinusOne = input.allowNMinusOne === true
    const previousSchemaVersion = input.previousSchemaVersion ?? null
    const rows: CompatibilityMatrixRow[] = input.nodes.map((node) => {
        const verdict = evaluateSchemaCompatibility({
            localSchemaVersion: node.schemaVersion,
            clusterSchemaVersion: state.clusterSchemaVersion,
            appVersion: node.appVersion,
            requiredAppVersion: state.requiredAppVersion,
            mode: 'readiness',
            allowNMinusOne,
            previousSchemaVersion,
        })
        if (verdict.compatible) {
            return {
                nodeId: node.nodeId,
                schemaVersion: node.schemaVersion,
                appVersion: node.appVersion,
                status: 'compatible',
            }
        }
        const status =
            verdict.code === SCHEMA_BEHIND
                ? 'SCHEMA_BEHIND'
                : verdict.code === SCHEMA_AHEAD
                  ? 'SCHEMA_AHEAD'
                  : 'unknown'
        return {
            nodeId: node.nodeId,
            schemaVersion: node.schemaVersion,
            appVersion: node.appVersion,
            status,
            code: verdict.code,
            reason: verdict.reason,
        }
    })

    return {
        available: true,
        clusterSchemaVersion: state.clusterSchemaVersion,
        requiredAppVersion: state.requiredAppVersion,
        nMinusOne: {
            allowed: allowNMinusOne,
            previousSchemaVersion,
        },
        rows,
    }
}
