import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

import { TABLE_OWNERSHIP } from './table-ownership'

/**
 * The BFF is stateless and owns no tables, so it must not import any schema
 * tables directly. This spec derives the tables it actually imports from the
 * schema package and fails when an import appears. Platform and identity tables
 * are contract-mediated; none may be imported directly.
 *
 * It scans source files only; no database or network is involved.
 */

const REPO_ROOT = join(__dirname, '..', '..', '..', '..')
const SCHEMA_GLOBAL_DIR = join(__dirname, '..', 'global')
const BFF_SRC_DIR = join(REPO_ROOT, 'apps', 'api', 'tier', 'bff', 'src')

/**
 * Shared in-process modules the BFF loads. They are not inside apps/api/tier/bff,
 * but the BFF process executes them and their schema imports are therefore BFF
 * table accesses too.
 */
const SHARED_BFF_FILES = [
    'apps/api/shared/src/core/authz/project-scope-capability/project-scope-capability.remote.ts',
    'apps/api/shared/src/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service.ts',
    'apps/api/shared/src/core/modules/platform-ingress/services/platform-config.service.ts',
    'apps/api/shared/src/core/modules/platform-ingress/services/app-instance.service.ts',
    'apps/api/shared/src/core/modules/events/repositories/core-event-log.repository.ts',
] as const

/** Platform audit/compliance tables migrated behind orchestratorPlatformInternalContract. */
const MIGRATED_PLATFORM_TABLES = [
    'audit_legal_holds',
    'compliance_evidence_bundles',
    'dsar_requests',
    'platform_audit_checkpoints',
    'platform_audit_events',
    'retention_enforcement_runs',
    'retention_policies',
] as const

/**
 * Platform tables whose legacy direct BFF reads were migrated behind contracts.
 * None may be read or written directly by the BFF.
 */
const LEGACY_PLATFORM_BFF_READ_TABLES = [
    'app_config',
    'app_instances',
    'core_event_logs',
] as const

/**
 * Genuine non-domain schema imports: the bare package entry exports migration-path
 * constants, and global/catalog describes PostgreSQL system catalogs
 * (`information_schema` / `pg_catalog`), not service-owned `pgTable` rows.
 * `drizzle.__drizzle_migrations` is likewise migration metadata, not a domain table.
 * Any other symbol imported from these specifiers fails below instead of slipping by.
 */
const EXTERNAL_SCHEMA_IMPORTS: Readonly<Record<string, readonly string[]>> = {
    '@deployer/schema': ['GLOBAL_MIGRATIONS_DIR'],
    '@deployer/schema/global/catalog': ['catalogTables'],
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

type SchemaTableDefinition = {
    readonly symbol: string
    readonly table: string
}

/**
 * Parse `export const <symbol> = pgTable('<table>', ...)` from every global schema
 * source file. Both single-line and multiline pgTable calls are matched.
 */
function schemaTablesByModule(): {
    moduleTables: Map<string, Map<string, string>>
    symbolTables: Map<string, string>
    moduleKeys: Set<string>
} {
    const moduleTables = new Map<string, Map<string, string>>()
    const symbolTables = new Map<string, string>()
    const moduleKeys = new Set<string>()
    const pattern =
        /export\s+const\s+([A-Za-z0-9_$]+)\s*=\s*pgTable\(\s*['"`]([a-z0-9_]+)['"`]/g

    for (const file of walkTs(SCHEMA_GLOBAL_DIR, { includeTests: false })) {
        const moduleKey = relative(SCHEMA_GLOBAL_DIR, file)
            .replace(/\\/g, '/')
            .replace(/\.ts$/, '')
        moduleKeys.add(moduleKey)
        const source = readFileSync(file, 'utf8')
        const definitions: SchemaTableDefinition[] = []
        for (const match of source.matchAll(pattern)) {
            definitions.push({ symbol: match[1]!, table: match[2]! })
        }
        if (definitions.length === 0) continue
        const perModule = new Map<string, string>()
        for (const definition of definitions) {
            perModule.set(definition.symbol, definition.table)
            symbolTables.set(definition.symbol, definition.table)
        }
        moduleTables.set(moduleKey, perModule)
    }
    return { moduleTables, symbolTables, moduleKeys }
}

type ParsedImport = {
    readonly specifier: string
    readonly names: readonly string[]
    readonly namespace: boolean
}

function parseImportClause(clause: string): {
    names: string[]
    namespace: boolean
} {
    const trimmed = clause.trim()
    if (trimmed.startsWith('*')) return { names: [], namespace: true }
    if (!trimmed.startsWith('{')) {
        return {
            names: [trimmed.split(/\s+as\s+/)[0]!.trim()],
            namespace: false,
        }
    }
    const inside = trimmed.slice(1, -1)
    const names = inside
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .filter((part) => !/^type\s+/.test(part))
        .map((part) => part.split(/\s+as\s+/)[0]!.trim())
        .filter((name) => name.length > 0)
    return { names, namespace: false }
}

function schemaImports(source: string): ParsedImport[] {
    const imports: ParsedImport[] = []
    const pattern =
        /import\s+(type\s+)?(\{[^}]*\}|\*\s+as\s+[A-Za-z0-9_$]+|[A-Za-z0-9_$]+)\s+from\s+['"](@deployer\/schema(?:\/[^'"]*)?)['"]/g
    for (const match of source.matchAll(pattern)) {
        if (match[1] !== undefined) continue
        const parsed = parseImportClause(match[2]!)
        if (!parsed.namespace && parsed.names.length === 0) continue
        imports.push({
            specifier: match[3]!,
            names: parsed.names,
            namespace: parsed.namespace,
        })
    }
    return imports
}

function moduleKeyForSpecifier(specifier: string): string | undefined {
    if (specifier === '@deployer/schema/global') return 'index'
    if (specifier.startsWith('@deployer/schema/global/')) {
        return specifier.slice('@deployer/schema/global/'.length)
    }
    return undefined
}

function collectAccess() {
    const { moduleTables, symbolTables, moduleKeys } = schemaTablesByModule()
    const importedTables = new Map<string, Set<string>>()
    const unresolvedModules: string[] = []
    const disallowedExternalSymbols: string[] = []

    const targetFiles = [
        ...walkTs(BFF_SRC_DIR, { includeTests: false }),
        ...SHARED_BFF_FILES.map((file) => join(REPO_ROOT, file)),
    ]

    for (const file of targetFiles) {
        const display = relative(REPO_ROOT, file).replace(/\\/g, '/')
        const source = readFileSync(file, 'utf8')
        for (const parsed of schemaImports(source)) {
            const externalAllowlist = EXTERNAL_SCHEMA_IMPORTS[parsed.specifier]
            if (externalAllowlist !== undefined) {
                for (const name of parsed.names) {
                    if (!externalAllowlist.includes(name)) {
                        disallowedExternalSymbols.push(
                            `${display}: ${parsed.specifier} -> ${name}`
                        )
                    }
                }
                continue
            }

            const moduleKey = moduleKeyForSpecifier(parsed.specifier)
            if (moduleKey === undefined || !moduleKeys.has(moduleKey)) {
                unresolvedModules.push(`${display}: ${parsed.specifier}`)
                continue
            }

            const tables = parsed.namespace
                ? [...(moduleTables.get(moduleKey)?.values() ?? [])]
                : parsed.names
                      .map((name) => symbolTables.get(name))
                      .filter((table): table is string => table !== undefined)

            for (const table of tables) {
                const locations = importedTables.get(table) ?? new Set<string>()
                locations.add(display)
                importedTables.set(table, locations)
            }
        }
    }

    return {
        importedTables,
        unresolvedModules,
        disallowedExternalSymbols,
    }
}

const access = collectAccess()
const importedTables = [...access.importedTables.keys()].sort()

describe('BFF table access', () => {
    it('imports no schema tables directly', () => {
        expect(importedTables).toEqual([])
        expect(
            access.unresolvedModules,
            'unknown schema module imports'
        ).toEqual([])
    })

    it('only uses allowlisted imports from non-domain schema modules', () => {
        expect(
            access.disallowedExternalSymbols,
            `unexpected external schema imports:\n  ${access.disallowedExternalSymbols.join('\n  ')}`
        ).toEqual([])
    })

    it('keeps migrated service-contract tables out of BFF direct access', () => {
        const expectedOwners = {
            groups: 'project',
            group_settings: 'project',
            deployment_queue_jobs: 'runtime',
            deployment_dead_letter_jobs: 'runtime',
        } as const
        for (const [table, owner] of Object.entries(expectedOwners)) {
            expect(TABLE_OWNERSHIP[table], `${table}: registry owner`).toBe(
                owner
            )
        }
        const migrated = new Set(Object.keys(expectedOwners))
        expect(
            importedTables.filter((table) => migrated.has(table)),
            'BFF must not import migrated service-contract tables directly'
        ).toEqual([])
    })

    it('never makes the BFF a writer in the ownership registry', () => {
        expect(Object.keys(TABLE_OWNERSHIP).length).toBeGreaterThan(0)
        expect(
            (Object.values(TABLE_OWNERSHIP) as string[]).filter(
                (owner) => owner === 'bff'
            ).length,
            'expected the registry to contain no bff-owned tables'
        ).toBe(0)
    })

    it('keeps migrated platform audit/compliance tables contract-mediated, not direct BFF SQL', () => {
        const platformTables = Object.keys(TABLE_OWNERSHIP).filter(
            (table) => TABLE_OWNERSHIP[table] === 'platform'
        )
        expect(platformTables.length).toBeGreaterThan(0)
        for (const table of platformTables) {
            expect(
                TABLE_OWNERSHIP[table],
                `${table}: platform remains the registered owner`
            ).toBe('platform')
        }
        for (const table of MIGRATED_PLATFORM_TABLES) {
            expect(
                TABLE_OWNERSHIP[table],
                `${table}: migrated platform owner`
            ).toBe('platform')
        }
        const migrated = new Set<string>(MIGRATED_PLATFORM_TABLES)
        expect(
            importedTables.filter((table) => migrated.has(table)),
            'BFF must not import migrated platform audit/compliance tables directly; writes go through orchestratorPlatformInternalContract'
        ).toEqual([])
    })

    it('keeps legacy platform tables off the direct BFF read path', () => {
        for (const table of LEGACY_PLATFORM_BFF_READ_TABLES) {
            expect(TABLE_OWNERSHIP[table], `${table}: registry owner`).toBe(
                'platform'
            )
        }
        const legacy = new Set<string>(LEGACY_PLATFORM_BFF_READ_TABLES)
        expect(
            importedTables.filter((table) => legacy.has(table)),
            'BFF-loaded shared modules must not import legacy platform tables directly'
        ).toEqual([])
    })

    it('keeps identity-owned notification tables contract-mediated and off the BFF direct path', () => {
        const notificationTables = [
            'alert_rules',
            'alert_silences',
            'alert_rule_states',
            'maintenance_windows',
            'notification_channels',
            'notification_deliveries',
            'notification_digest_queue',
            'notification_escalation_events',
            'notification_escalation_policies',
            'notification_escalation_steps',
            'notification_incident_escalations',
            'notification_incidents',
            'notification_preferences',
            'on_call_overrides',
            'on_call_schedule_members',
            'on_call_schedules',
        ]
        for (const table of notificationTables) {
            expect(TABLE_OWNERSHIP[table], `${table}: registry owner`).toBe(
                'identity'
            )
        }
        const notification = new Set<string>(notificationTables)
        expect(
            importedTables.filter((table) => notification.has(table)),
            'BFF must not import identity-owned notification tables directly'
        ).toEqual([])
    })
})
