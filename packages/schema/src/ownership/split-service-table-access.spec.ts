import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
    isInfrastructure,
    ownerOf,
    type TableOwner,
} from './table-ownership'

/**
 * Split-tier services may only import tables they own, plus the explicit
 * cross-owner residuals below. Everything else must go through peer read
 * contracts (`projectInternalReadsContract`, `runtimeInternalReadsContract`,
 * `fleetInternalReadsContract`, `identityInternalReadsContract`).
 *
 * Models `bff-table-access.spec.ts`: parse `pgTable` exports from the global
 * schema, scan non-test split-tier source for value named schema imports, and
 * resolve the imported symbols to SQL table names. Own tables, infrastructure
 * tables and platform-owned tables (D2 platform-core scope) are ignored.
 *
 * Namespace imports (`import * as globalSchema`) are schema-wide introspection,
 * not named table references; the remaining fleet encrypted-column scan is
 * recorded in `docs/architecture/database-per-service.md`.
 */

const REPO_ROOT = join(__dirname, '..', '..', '..', '..')
const SCHEMA_GLOBAL_DIR = join(__dirname, '..', 'global')
const SCHEMA_SERVICE_DIR = join(__dirname, '..', 'service')

const SPLIT_SERVICES = [
    'identity',
    'project',
    'runtime',
    'fleet',
    'health',
] as const
type SplitService = (typeof SPLIT_SERVICES)[number]

const SERVICE_SRC_DIRS: readonly {
    readonly service: SplitService
    readonly dir: string
}[] = SPLIT_SERVICES.map((service) => ({
    service,
    dir: join(REPO_ROOT, 'apps', 'api', 'tier', service, 'src'),
}))

/**
 * Remaining direct cross-owner writes after D1 migrated split-tier reads and
 * shared-module cross-owner SQL was converted to peer contracts.
 * Keyed `${repo-relative file}::${table}`.
 */
const ALLOWED_CROSS_OWNER_WRITES = {} as const

/**
 * Remaining non-query schema references after D1: local table DDL pointing at
 * a cross-owner table id. These run no query against the owner table.
 */
const ALLOWED_CROSS_OWNER_SCHEMA_REFS = {} as const

function isAllowedCrossOwnerRef(key: string): boolean {
    return (
        key in ALLOWED_CROSS_OWNER_WRITES ||
        key in ALLOWED_CROSS_OWNER_SCHEMA_REFS
    )
}

function isTestFile(name: string): boolean {
    return (
        name.includes('.spec.') ||
        name.includes('-spec.') ||
        name.includes('.test.')
    )
}

function walkTs(dir: string, options: { includeTests: boolean }): string[] {
    const files: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
            if (
                !options.includeTests &&
                (entry.name === '__tests__' || entry.name === 'e2e')
            ) {
                continue
            }
            files.push(...walkTs(full, options))
        } else if (
            entry.isFile() &&
            entry.name.endsWith('.ts') &&
            (options.includeTests || !isTestFile(entry.name))
        ) {
            files.push(full)
        }
    }
    return files
}

type SchemaTables = {
    readonly symbolTables: Map<string, Set<string>>
    readonly moduleKeys: Set<string>
}

/**
 * Parse `export const <symbol> = pgTable('<table>', ...)` from every global
 * schema source file and record the valid named-import module keys for the
 * global and service schema entrypoints.
 */
function schemaTablesByModule(): SchemaTables {
    const symbolTables = new Map<string, Set<string>>()
    const moduleKeys = new Set<string>()
    const pattern =
        /export\s+const\s+([A-Za-z0-9_$]+)\s*=\s*pgTable\(\s*['"`]([a-z0-9_]+)['"`]/g

    for (const file of walkTs(SCHEMA_GLOBAL_DIR, { includeTests: false })) {
        const key = relative(SCHEMA_GLOBAL_DIR, file)
            .replace(/\\/g, '/')
            .replace(/\.ts$/, '')
        moduleKeys.add(`global:${key}`)
        const source = readFileSync(file, 'utf8')
        for (const match of source.matchAll(pattern)) {
            const symbol = match[1]!
            const table = match[2]!
            const tables = symbolTables.get(symbol) ?? new Set<string>()
            tables.add(table)
            symbolTables.set(symbol, tables)
        }
    }

    for (const file of walkTs(SCHEMA_SERVICE_DIR, { includeTests: false })) {
        const key = relative(SCHEMA_SERVICE_DIR, file)
            .replace(/\\/g, '/')
            .replace(/\.ts$/, '')
        moduleKeys.add(`service:${key}`)
        if (key.endsWith('/index')) {
            moduleKeys.add(`service:${key.slice(0, -'/index'.length)}`)
        }
    }

    return { symbolTables, moduleKeys }
}

type ParsedImport = {
    readonly specifier: string
    readonly names: readonly string[]
}

function parseNamedImportNames(clause: string): string[] {
    return clause
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .filter((part) => !part.startsWith('type '))
        .map((part) => part.split(/\s+as\s+/)[0]!.trim())
        .filter((name) => name.length > 0)
}

/**
 * Named schema imports only, value imports only. `import type { ... }` and
 * inline `type` specifiers are skipped; namespace imports are not named table
 * references and are handled by the docs inventory instead.
 */
function schemaImports(source: string): ParsedImport[] {
    const imports: ParsedImport[] = []
    const pattern =
        /import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"](@deployer\/schema(?:\/(?:global|service)(?:\/[^'"]*)?)?)['"]/g

    for (const match of source.matchAll(pattern)) {
        const typeOnly = match[1] !== undefined
        if (typeOnly) continue
        imports.push({
            specifier: match[3]!,
            names: parseNamedImportNames(match[2]!),
        })
    }
    return imports
}

function moduleKeyForSpecifier(specifier: string): string | undefined {
    if (specifier === '@deployer/schema/global') return 'global:index'
    if (specifier.startsWith('@deployer/schema/global/')) {
        return `global:${specifier.slice('@deployer/schema/global/'.length)}`
    }
    if (specifier.startsWith('@deployer/schema/service/')) {
        return `service:${specifier.slice('@deployer/schema/service/'.length)}`
    }
    return undefined
}

type CrossOwnerRead = {
    readonly file: string
    readonly table: string
    readonly owner: TableOwner | undefined
    readonly service: SplitService
}

function collectAccess() {
    const { symbolTables, moduleKeys } = schemaTablesByModule()
    const importedTables = new Map<string, Set<string>>()
    const crossOwnerReads = new Map<string, CrossOwnerRead>()
    const unresolvedModules: string[] = []

    for (const { service, dir } of SERVICE_SRC_DIRS) {
        for (const file of walkTs(dir, { includeTests: false })) {
            const display = relative(REPO_ROOT, file).replace(/\\/g, '/')
            const source = readFileSync(file, 'utf8')
            for (const parsed of schemaImports(source)) {
                if (parsed.names.length === 0) continue

                if (parsed.specifier !== '@deployer/schema') {
                    const moduleKey = moduleKeyForSpecifier(parsed.specifier)
                    if (moduleKey === undefined || !moduleKeys.has(moduleKey)) {
                        unresolvedModules.push(
                            `${display}: ${parsed.specifier}`
                        )
                        continue
                    }
                }

                const tables = new Set<string>()
                for (const name of parsed.names) {
                    for (const table of symbolTables.get(name) ?? []) {
                        tables.add(table)
                    }
                }

                for (const table of tables) {
                    const locations =
                        importedTables.get(table) ?? new Set<string>()
                    locations.add(display)
                    importedTables.set(table, locations)

                    if (isInfrastructure(table)) continue
                    const owner = ownerOf(table)
                    if (owner === service) continue
                    if (owner === 'platform') continue

                    const key = `${display}::${table}`
                    if (!crossOwnerReads.has(key)) {
                        crossOwnerReads.set(key, {
                            file: display,
                            table,
                            owner,
                            service,
                        })
                    }
                }
            }
        }
    }

    return { importedTables, crossOwnerReads, unresolvedModules }
}

const access = collectAccess()
const allowedCrossOwnerRefs = new Set([
    ...Object.keys(ALLOWED_CROSS_OWNER_WRITES),
    ...Object.keys(ALLOWED_CROSS_OWNER_SCHEMA_REFS),
])

describe('split-service table access', () => {
    it('resolves a plausible number of schema tables from global pgTable exports', () => {
        expect(schemaTablesByModule().symbolTables.size).toBeGreaterThan(50)
        expect(
            access.unresolvedModules,
            'unknown schema module imports'
        ).toEqual([])
    })

    it('scans a plausible number of schema table imports from split services', () => {
        expect(access.importedTables.size).toBeGreaterThan(20)
    })

    it('ignores own tables, infrastructure tables and platform-owned tables', () => {
        // The scan sees infrastructure and platform imports, so the exclusion
        // assertions below are not vacuous.
        expect(access.importedTables.has('local_event_outbox')).toBe(true)
        expect(access.importedTables.has('app_config')).toBe(true)
        for (const ref of access.crossOwnerReads.values()) {
            expect(ref.owner, `${ref.file} -> ${ref.table}`).not.toBe('platform')
            expect(ref.owner, `${ref.file} -> ${ref.table}`).not.toBe(
                ref.service
            )
            expect(isInfrastructure(ref.table), ref.table).toBe(false)
        }
    })

    it('allows only the explicit remaining cross-owner writes and schema references', () => {
        const unexpected = [...access.crossOwnerReads.entries()]
            .filter(([key]) => !isAllowedCrossOwnerRef(key))
            .map(
                ([, ref]) =>
                    `${ref.file} -> ${ref.table} (owner: ${ref.owner ?? 'unknown'}; reader: ${ref.service})`
            )
            .sort()
        expect(
            unexpected,
            `Split services import cross-owner tables outside the explicit allowlist:\n  ${unexpected.join('\n  ')}`
        ).toEqual([])
    })

    it('keeps no stale allowlist entries after migrated reads are removed', () => {
        const stale = [...allowedCrossOwnerRefs]
            .filter((key) => !access.crossOwnerReads.has(key))
            .sort()
        expect(
            stale,
            `These cross-owner allowlist entries no longer match a live import; remove them:\n  ${stale.join('\n  ')}`
        ).toEqual([])
    })
})
