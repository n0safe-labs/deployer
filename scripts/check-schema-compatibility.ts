#!/usr/bin/env bun
/**
 * Pre-pull schema gate for `scripts/upgrade.sh` (I06 Feature 3).
 *
 * Compares the target release's schema/app version with the running release
 * and the cluster migration consensus BEFORE pulling images. A refusal is a
 * typed JSON result and exit 1; missing inputs or missing cluster state are
 * never treated as healthy.
 *
 * Usage:
 *   bun --bun scripts/check-schema-compatibility.ts \
 *     --current-version 1.0.0 --current-schema 20261216023400_0393_x \
 *     --target-version 1.1.0 --target-schema 20261216023500_0394_y \
 *     --required-app-version 1.1.0 [--cluster-schema <schema>]
 *
 * Or supply target fields from a signed release manifest:
 *   ... --manifest release/release-manifest.json
 */
import { readFileSync } from 'node:fs'

export const SCHEMA_COMPATIBILITY_MANUAL_PATH =
    'docs/feature-wave/I06-integration.md#migration-compatibility'

export type PrePullSchemaGateCode =
    | 'SCHEMA_BEHIND'
    | 'SCHEMA_AHEAD'
    | 'SCHEMA_INCOMPATIBLE'
    | 'SCHEMA_STATE_UNKNOWN'

export interface PrePullSchemaGateInput {
    readonly currentVersion: string
    readonly currentSchema: string
    readonly targetVersion: string
    readonly targetSchema: string
    readonly requiredAppVersion?: string | null
    /** Alias accepted from release manifests / CLI. */
    readonly minAppVersion?: string | null
    readonly clusterSchema?: string | null
}

export type PrePullSchemaGateResult =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: PrePullSchemaGateCode
          readonly reason: string
          readonly dependency?: string
          readonly manualPath: string
      }

function parseMigrationVersion(
    value: string | null | undefined
): number | null {
    if (typeof value !== 'string') return null
    const match = /^(\d{14})_/.exec(value.trim())
    if (match === null) return null
    const timestamp = Number(match[1])
    return Number.isSafeInteger(timestamp) ? timestamp : null
}

function parseSemver(value: string | null | undefined): {
    readonly major: number
    readonly minor: number
    readonly patch: number
} | null {
    if (typeof value !== 'string') return null
    const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/i.exec(
        value.trim()
    )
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

function compareVersions(
    left: {
        readonly major: number
        readonly minor: number
        readonly patch: number
    },
    right: {
        readonly major: number
        readonly minor: number
        readonly patch: number
    }
): number {
    if (left.major !== right.major) return left.major < right.major ? -1 : 1
    if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1
    if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1
    return 0
}

function refuse(
    code: PrePullSchemaGateCode,
    reason: string,
    dependency?: string
): PrePullSchemaGateResult {
    return {
        ok: false,
        code,
        reason,
        ...(dependency === undefined ? {} : { dependency }),
        manualPath: SCHEMA_COMPATIBILITY_MANUAL_PATH,
    }
}

/**
 * Pure pre-pull gate. The cluster consensus baseline is the explicitly
 * supplied `clusterSchema`, or the current schema when no cluster value is
 * available. Target schema behind cluster consensus is SCHEMA_BEHIND; a target
 * app jump over one minor / across majors, or any downgrade, is
 * SCHEMA_INCOMPATIBLE; running app below target minAppVersion is SCHEMA_BEHIND.
 */
export function evaluatePrePullSchemaGate(
    input: PrePullSchemaGateInput
): PrePullSchemaGateResult {
    const requiredAppVersion =
        input.requiredAppVersion ?? input.minAppVersion ?? ''
    const missing: string[] = []
    if (
        typeof input.currentVersion !== 'string' ||
        input.currentVersion.trim().length === 0
    )
        missing.push('currentVersion')
    if (
        typeof input.currentSchema !== 'string' ||
        input.currentSchema.trim().length === 0
    )
        missing.push('currentSchema')
    if (
        typeof input.targetVersion !== 'string' ||
        input.targetVersion.trim().length === 0
    )
        missing.push('targetVersion')
    if (
        typeof input.targetSchema !== 'string' ||
        input.targetSchema.trim().length === 0
    )
        missing.push('targetSchema')
    if (requiredAppVersion.trim().length === 0)
        missing.push('requiredAppVersion')
    if (missing.length > 0) {
        return refuse(
            'SCHEMA_STATE_UNKNOWN',
            `Missing required pre-pull gate input(s): ${missing.join(', ')}.`
        )
    }

    const currentSchemaAt = parseMigrationVersion(input.currentSchema)
    const targetSchemaAt = parseMigrationVersion(input.targetSchema)
    if (currentSchemaAt === null || targetSchemaAt === null) {
        return refuse(
            'SCHEMA_INCOMPATIBLE',
            `Schema version must carry a parseable 14-digit migration timestamp prefix (current='${input.currentSchema}', target='${input.targetSchema}').`
        )
    }

    const clusterSchema =
        input.clusterSchema !== undefined &&
        input.clusterSchema !== null &&
        input.clusterSchema.trim().length > 0
            ? input.clusterSchema
            : input.currentSchema
    const clusterSchemaAt = parseMigrationVersion(clusterSchema)
    if (clusterSchemaAt === null) {
        return refuse(
            'SCHEMA_INCOMPATIBLE',
            `Cluster/current schema version '${clusterSchema}' is missing a parseable 14-digit migration timestamp prefix.`
        )
    }

    const currentSemver = parseSemver(input.currentVersion)
    const targetSemver = parseSemver(input.targetVersion)
    const requiredSemver = parseSemver(requiredAppVersion)
    if (
        currentSemver === null ||
        targetSemver === null ||
        requiredSemver === null
    ) {
        return refuse(
            'SCHEMA_INCOMPATIBLE',
            `Versions must be parseable semver (current='${input.currentVersion}', target='${input.targetVersion}', requiredAppVersion='${requiredAppVersion}').`
        )
    }

    if (compareVersions(targetSemver, currentSemver) < 0) {
        return refuse(
            'SCHEMA_INCOMPATIBLE',
            `Downgrade from '${input.currentVersion}' to '${input.targetVersion}' is not allowed.`
        )
    }

    if (targetSchemaAt < currentSchemaAt) {
        return refuse(
            'SCHEMA_INCOMPATIBLE',
            `Target schema '${input.targetSchema}' is older than current schema '${input.currentSchema}'; schema downgrade is not allowed.`
        )
    }

    if (targetSchemaAt < clusterSchemaAt) {
        return refuse(
            'SCHEMA_BEHIND',
            `Target schema '${input.targetSchema}' is behind cluster schema consensus '${clusterSchema}'.`,
            'cluster-migration-state'
        )
    }

    if (targetSemver.major !== currentSemver.major) {
        return refuse(
            'SCHEMA_INCOMPATIBLE',
            `Major version change '${input.currentVersion}' -> '${input.targetVersion}' is not compatible.`
        )
    }
    if (targetSemver.minor - currentSemver.minor > 1) {
        return refuse(
            'SCHEMA_INCOMPATIBLE',
            `Minor version jump '${input.currentVersion}' -> '${input.targetVersion}' exceeds the N-1 window (at most one minor).`
        )
    }

    if (compareVersions(currentSemver, requiredSemver) < 0) {
        return refuse(
            'SCHEMA_BEHIND',
            `Current app version '${input.currentVersion}' is below target minAppVersion '${requiredAppVersion}'.`
        )
    }

    return { ok: true }
}

interface CliOptions {
    currentVersion?: string
    currentSchema?: string
    targetVersion?: string
    targetSchema?: string
    requiredAppVersion?: string
    clusterSchema?: string
    manifest?: string
}

interface ParsedArgs {
    readonly help: boolean
    readonly options: CliOptions
}

function parseArgs(argv: readonly string[]): ParsedArgs {
    const options: CliOptions = {}
    const takeValue = (
        argument: string | undefined,
        index: number
    ): { value: string; next: number } => {
        if (argument === undefined) throw new Error('flag needs a value')
        const equals = argument.indexOf('=')
        if (equals !== -1) {
            return { value: argument.slice(equals + 1), next: index }
        }
        const nextValue = argv[index + 1]
        if (nextValue === undefined) {
            throw new Error(`${argument} needs a value`)
        }
        return { value: nextValue, next: index + 1 }
    }

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]
        if (argument === undefined) break
        if (argument === '--help' || argument === '-h') {
            return { help: true, options }
        }
        const name = argument.includes('=')
            ? argument.slice(0, argument.indexOf('='))
            : argument
        let value: string
        if (argument.includes('=')) {
            value = argument.slice(argument.indexOf('=') + 1)
        } else {
            const taken = takeValue(argument, index)
            value = taken.value
            index = taken.next
        }
        switch (name) {
            case '--current-version':
                options.currentVersion = value
                break
            case '--current-schema':
                options.currentSchema = value
                break
            case '--target-version':
                options.targetVersion = value
                break
            case '--target-schema':
                options.targetSchema = value
                break
            case '--required-app-version':
            case '--min-app-version':
                options.requiredAppVersion = value
                break
            case '--cluster-schema':
                options.clusterSchema = value
                break
            case '--manifest':
                options.manifest = value
                break
            default:
                throw new Error(`Unknown argument '${argument}' (try --help)`)
        }
    }
    return { help: false, options }
}

const USAGE = `Usage: bun --bun scripts/check-schema-compatibility.ts [options]

Options:
  --current-version <semver>
  --current-schema <migration-id>
  --target-version <semver>
  --target-schema <migration-id>
  --required-app-version <semver>   (alias: --min-app-version)
  --cluster-schema <migration-id>   (defaults to --current-schema)
  --manifest <path>                 release manifest JSON
  -h, --help`

function readManifestFields(path: string): {
    targetVersion?: string
    targetSchema?: string
    requiredAppVersion?: string
} {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('manifest is not a JSON object')
    }
    const record = parsed as Record<string, unknown>
    const release = record.release
    if (typeof release !== 'object' || release === null) {
        throw new Error("manifest has no 'release' object")
    }
    const releaseRecord = release as Record<string, unknown>
    const schema = releaseRecord.schema
    const schemaRecord =
        typeof schema === 'object' && schema !== null
            ? (schema as Record<string, unknown>)
            : {}
    return {
        ...(typeof releaseRecord.version === 'string'
            ? { targetVersion: releaseRecord.version }
            : {}),
        ...(typeof schemaRecord.global === 'string'
            ? { targetSchema: schemaRecord.global }
            : {}),
        ...(typeof schemaRecord.minAppVersion === 'string'
            ? { requiredAppVersion: schemaRecord.minAppVersion }
            : {}),
    }
}

function main(argv: readonly string[]): number {
    let parsed: ParsedArgs
    try {
        parsed = parseArgs(argv)
    } catch (error) {
        console.error(
            `error: ${error instanceof Error ? error.message : String(error)}`
        )
        console.error(USAGE)
        return 1
    }
    if (parsed.help) {
        console.log(USAGE)
        return 0
    }

    let manifestFields: {
        targetVersion?: string
        targetSchema?: string
        requiredAppVersion?: string
    } = {}
    if (parsed.options.manifest !== undefined) {
        try {
            manifestFields = readManifestFields(parsed.options.manifest)
        } catch (error) {
            console.error(
                JSON.stringify({
                    ok: false,
                    code: 'SCHEMA_STATE_UNKNOWN',
                    reason: `Release manifest could not be read: ${error instanceof Error ? error.message : String(error)}`,
                    manualPath: SCHEMA_COMPATIBILITY_MANUAL_PATH,
                })
            )
            return 1
        }
    }

    const result = evaluatePrePullSchemaGate({
        currentVersion: parsed.options.currentVersion ?? '',
        currentSchema: parsed.options.currentSchema ?? '',
        targetVersion:
            parsed.options.targetVersion ?? manifestFields.targetVersion ?? '',
        targetSchema:
            parsed.options.targetSchema ?? manifestFields.targetSchema ?? '',
        requiredAppVersion:
            parsed.options.requiredAppVersion ??
            manifestFields.requiredAppVersion ??
            '',
        clusterSchema: parsed.options.clusterSchema,
    })

    if (result.ok) {
        console.log('PASS: pre-pull schema compatibility gate satisfied.')
        return 0
    }
    console.error(JSON.stringify(result, null, 2))
    return 1
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
