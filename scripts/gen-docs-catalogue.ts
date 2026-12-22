#!/usr/bin/env bun
/**
 * Generate (or verify) `docs/feature-catalogue.md` from live repository sources.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The docs governance feature wants one source-linked map of what the platform
 * actually contains: feature-wave roadmaps and integration records, dashboard
 * routes, contract barrel modules, and declared table ownership. Every section
 * is DERIVED from the tree, so a hand-maintained catalogue cannot quietly drift
 * from the routes, contract barrels or ownership registry it claims to describe.
 *
 * ── SOURCES OF TRUTH ────────────────────────────────────────────────────────
 * - Features: `docs/feature-wave/[A-Z]00-roadmap.md` bundle tables and
 *   `docs/feature-wave/*-integration.md` records.
 * - Routes: `apps/dashboard/src/app/**\/route.info.ts` (the route path is the
 *   folder path with route groups such as `(app)` removed).
 * - Contracts: `packages/contracts/<pkg>/index.ts` relative export statements.
 * - Ownership: `packages/schema/src/ownership/table-ownership.ts`
 *   (`TABLE_OWNERSHIP`, `SHARED_TABLES`, `INFRASTRUCTURE_TABLES`).
 *
 * ── MODES ───────────────────────────────────────────────────────────────────
 *   bun --bun scripts/gen-docs-catalogue.ts           write the catalogue (default)
 *   bun --bun scripts/gen-docs-catalogue.ts --write   same as default
 *   bun --bun scripts/gen-docs-catalogue.ts --check   fail (exit 1) when stale
 *
 * `--check` is read-only: it never creates or rewrites a file. Output is
 * deterministic and sorted, so regenerating without a source change is a no-op.
 */
import {
    existsSync,
    readFileSync,
    readdirSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
    INFRASTRUCTURE_TABLES,
    SHARED_TABLES,
    TABLE_OWNERSHIP,
    type SharedTable,
    type TableOwner,
} from '../packages/schema/src/ownership/table-ownership'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

export const CATALOGUE_PATH = 'docs/feature-catalogue.md'
const FEATURE_WAVE_DIR = 'docs/feature-wave'
const DASHBOARD_APP_DIR = 'apps/dashboard/src/app'
const CONTRACTS_DIR = 'packages/contracts'
const OWNERSHIP_SOURCE = 'packages/schema/src/ownership/table-ownership.ts'

export interface CatalogueRoute {
    readonly path: string
    readonly name: string
    readonly page: boolean
    readonly layout: boolean
    readonly source: string
    readonly line: number
}

export interface RoadmapBundle {
    readonly bundle: string
    readonly features: string
    readonly slots: string
    readonly source: string
    readonly line: number
}

export interface RoadmapRecord {
    readonly wave: string
    readonly title: string
    readonly source: string
    readonly line: number
    readonly bundles: readonly RoadmapBundle[]
}

export interface IntegrationRecord {
    readonly bundle: string
    readonly title: string
    readonly source: string
    readonly line: number
}

export interface ContractExport {
    readonly specifier: string
    readonly line: number
}

export interface ContractModule {
    readonly specifier: string
    readonly source: string
    readonly line: number
}

export interface ContractPackage {
    readonly name: string
    readonly directory: string
    readonly barrel: string
    readonly modules: readonly ContractModule[]
}

export interface OwnershipTable {
    readonly table: string
    readonly owner: TableOwner
    readonly access: string
    readonly source: string
    readonly line: number
}

export interface OwnershipGroup {
    readonly owner: TableOwner
    readonly tables: readonly OwnershipTable[]
}

export interface CatalogueModel {
    readonly roadmaps: readonly RoadmapRecord[]
    readonly integrations: readonly IntegrationRecord[]
    readonly routes: readonly CatalogueRoute[]
    readonly contracts: readonly ContractPackage[]
    readonly ownership: readonly OwnershipGroup[]
}

function compareText(left: string, right: string): number {
    if (left < right) return -1
    if (left > right) return 1
    return 0
}

function normalizePath(file: string): string {
    return file.replace(/\\/g, '/').replace(/^\.\//, '')
}

function lineAt(source: string, index: number): number {
    let line = 1
    for (let i = 0; i < index && i < source.length; i += 1) {
        if (source[i] === '\n') line += 1
    }
    return line
}

function firstHeading(source: string): string {
    const match = /^#\s+(.+)$/m.exec(source)
    return match?.[1]?.trim() ?? ''
}

function collapseCell(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
}

/** Route path for a `route.info.ts` file: Next folder path minus route groups. */
export function routePathFromFile(file: string): string {
    const normalized = normalizePath(file)
    const prefix = `${DASHBOARD_APP_DIR}/`
    const relative = normalized.startsWith(prefix)
        ? normalized.slice(prefix.length)
        : normalized
    const withoutFile =
        relative === 'route.info.ts'
            ? ''
            : relative
                  .replace(/\/route\.info\.ts$/, '')
                  .replace(/^route\.info\.ts$/, '')
    const segments = withoutFile
        .split('/')
        .filter((segment) => segment !== '' && !/^\(.+\)$/.test(segment))
    return segments.length === 0 ? '/' : `/${segments.join('/')}`
}

/** Pure parse of one `route.info.ts` source file. */
export function parseRouteInfo(source: string, file: string): CatalogueRoute {
    const page = /export\s+const\s+page\s*=\s*(true|false)/.exec(source)
    const layout = /export\s+const\s+layout\s*=\s*(true|false)/.exec(source)
    const name = /name\s*:\s*['"]([^'"]+)['"]/.exec(source)
    const routeIndex = source.search(/export\s+const\s+Route\b/)
    return {
        path: routePathFromFile(file),
        name: name?.[1] ?? 'Unknown',
        page: page?.[1] === 'true',
        layout: layout?.[1] === 'true',
        source: normalizePath(file),
        line: routeIndex === -1 ? 1 : lineAt(source, routeIndex),
    }
}

interface MarkdownRow {
    readonly line: number
    readonly cells: readonly string[]
}

function splitMarkdownRow(line: string): readonly string[] {
    const trimmed = line.trim()
    const inner =
        trimmed.startsWith('|') && trimmed.endsWith('|')
            ? trimmed.slice(1, -1)
            : trimmed
    const cells: string[] = []
    let current = ''
    for (let i = 0; i < inner.length; i += 1) {
        const char = inner[i] ?? ''
        if (char === '\\' && inner[i + 1] === '|') {
            current += '|'
            i += 1
        } else if (char === '|') {
            cells.push(current.trim())
            current = ''
        } else {
            current += char
        }
    }
    cells.push(current.trim())
    return cells
}

function markdownTables(source: string): readonly {
    readonly header: readonly string[]
    readonly rows: readonly MarkdownRow[]
}[] {
    const lines = source.split('\n')
    const tables: {
        header: string[]
        rows: MarkdownRow[]
    }[] = []
    let i = 0
    while (i < lines.length) {
        const line = lines[i] ?? ''
        const next = lines[i + 1] ?? ''
        if (line.trim().startsWith('|') && /^\s*\|?\s*:?-{3,}/.test(next)) {
            const header = splitMarkdownRow(line)
            const rows: MarkdownRow[] = []
            let j = i + 2
            while (j < lines.length) {
                const rowLine = lines[j] ?? ''
                if (!rowLine.trim().startsWith('|')) break
                rows.push({
                    line: j + 1,
                    cells: splitMarkdownRow(rowLine),
                })
                j += 1
            }
            tables.push({ header, rows })
            i = j
        } else {
            i += 1
        }
    }
    return tables
}

/** Pure parse of a wave roadmap: every `Bundle *` table row plus its source line. */
export function parseRoadmapFile(source: string, file: string): RoadmapRecord {
    const normalized = normalizePath(file)
    const wave =
        /(?:^|\/)([A-Z])00-roadmap\.md$/.exec(normalized)?.[1] ??
        normalized.slice(0, 1).toUpperCase()
    const bundles: RoadmapBundle[] = []
    for (const table of markdownTables(source)) {
        const bundleIndex = table.header.findIndex((cell) =>
            /^bundle$/i.test(cell)
        )
        if (bundleIndex === -1) continue
        const featureIndex = table.header.findIndex((cell) =>
            /feature/i.test(cell)
        )
        const slotIndex = table.header.findIndex((cell) =>
            /slot|migration/i.test(cell)
        )
        for (const row of table.rows) {
            const bundle = (row.cells[bundleIndex] ?? '').trim()
            if (!/^[A-Z]\d{2}$/.test(bundle)) continue
            const fallback = row.cells.find(
                (cell, index) => index !== bundleIndex && cell.trim() !== ''
            )
            bundles.push({
                bundle,
                features: collapseCell(
                    (featureIndex >= 0 ? row.cells[featureIndex] : fallback) ??
                        ''
                ),
                slots: collapseCell(
                    (slotIndex >= 0 ? row.cells[slotIndex] : '') ?? ''
                ),
                source: normalized,
                line: row.line,
            })
        }
    }
    bundles.sort(
        (left, right) =>
            compareText(left.bundle, right.bundle) ||
            compareText(left.features, right.features)
    )
    return {
        wave,
        title: firstHeading(source) || `${wave}-wave`,
        source: normalized,
        line: 1,
        bundles,
    }
}

/** Pure parse of a `*-integration.md` record title and bundle id. */
export function parseIntegrationDoc(
    source: string,
    file: string
): IntegrationRecord {
    const normalized = normalizePath(file)
    const base = normalized.slice(normalized.lastIndexOf('/') + 1)
    const bundle = /^([A-Z]\d{2})/.exec(base)?.[1] ?? '—'
    return {
        bundle,
        title: firstHeading(source) || base,
        source: normalized,
        line: 1,
    }
}

/** Relative export specifiers named by a contract barrel `index.ts`. */
export function parseContractExports(
    source: string
): readonly ContractExport[] {
    const pattern = /export\s+(?:\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]/g
    const exports: ContractExport[] = []
    for (const match of source.matchAll(pattern)) {
        const specifier = match[1] ?? ''
        if (!specifier.startsWith('.')) continue
        exports.push({
            specifier,
            line: lineAt(source, match.index ?? 0),
        })
    }
    return exports.sort(
        (left, right) =>
            compareText(left.specifier, right.specifier) ||
            left.line - right.line
    )
}

/** First source line naming each table in `table-ownership.ts`. */
export function findOwnershipLines(
    source: string,
    tables: readonly string[]
): ReadonlyMap<string, number> {
    const lines = source.split('\n')
    const found = new Map<string, number>()
    for (const table of tables) {
        const escaped = table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const keyPattern = new RegExp(
            `^\\s*${escaped}\\s*:\\s*['"]|^\\s*table\\s*:\\s*['"]${escaped}['"]`
        )
        for (let i = 0; i < lines.length; i += 1) {
            if (keyPattern.test(lines[i] ?? '')) {
                found.set(table, i + 1)
                break
            }
        }
    }
    return found
}

/** Group every declared table by writer/owner with shared/infrastructure notes. */
export function deriveOwnershipGroups(
    tableOwnership: Readonly<Record<string, TableOwner>>,
    sharedTables: readonly SharedTable[],
    infrastructureTables: readonly { readonly table: string }[],
    source = OWNERSHIP_SOURCE,
    lines: ReadonlyMap<string, number> = new Map()
): readonly OwnershipGroup[] {
    const sharedByTable = new Map(
        sharedTables.map((entry) => [entry.table, entry])
    )
    const infrastructure = new Set(
        infrastructureTables.map((entry) => entry.table)
    )
    const ownerByTable = new Map<string, TableOwner>()
    for (const [table, owner] of Object.entries(tableOwnership)) {
        ownerByTable.set(table, owner)
    }
    for (const shared of sharedTables) {
        ownerByTable.set(shared.table, shared.writer)
    }
    for (const entry of infrastructureTables) {
        if (!ownerByTable.has(entry.table)) {
            ownerByTable.set(entry.table, 'platform')
        }
    }

    const groups = new Map<TableOwner, OwnershipTable[]>()
    for (const [table, owner] of ownerByTable) {
        const shared = sharedByTable.get(table)
        let access = 'owner'
        if (shared !== undefined) {
            const readers =
                shared.readers.length === 0
                    ? 'none'
                    : [...shared.readers].sort(compareText).join(', ')
            access = `shared — writer ${shared.writer}; readers ${readers}`
        } else if (infrastructure.has(table)) {
            access = 'infrastructure — any owner may read/write'
        }
        const entries = groups.get(owner) ?? []
        entries.push({
            table,
            owner,
            access,
            source,
            line: lines.get(table) ?? 1,
        })
        groups.set(owner, entries)
    }

    return [...groups.entries()]
        .sort(([left], [right]) => compareText(left, right))
        .map(([owner, tables]) => ({
            owner,
            tables: [...tables].sort((left, right) =>
                compareText(left.table, right.table)
            ),
        }))
}

/** Assemble the full deterministic model from already-parsed inputs. */
export function buildCatalogueModel(input: {
    readonly roadmaps: readonly RoadmapRecord[]
    readonly integrations: readonly IntegrationRecord[]
    readonly routes: readonly CatalogueRoute[]
    readonly contracts: readonly ContractPackage[]
    readonly ownership: readonly OwnershipGroup[]
}): CatalogueModel {
    return {
        roadmaps: [...input.roadmaps].sort(
            (left, right) =>
                compareText(left.wave, right.wave) ||
                compareText(left.source, right.source)
        ),
        integrations: [...input.integrations].sort(
            (left, right) =>
                compareText(left.bundle, right.bundle) ||
                compareText(left.source, right.source)
        ),
        routes: [...input.routes].sort(
            (left, right) =>
                compareText(left.path, right.path) ||
                compareText(left.name, right.name) ||
                compareText(left.source, right.source)
        ),
        contracts: [...input.contracts]
            .map((pkg) => ({
                ...pkg,
                modules: [...pkg.modules].sort(
                    (left, right) =>
                        compareText(left.specifier, right.specifier) ||
                        compareText(left.source, right.source)
                ),
            }))
            .sort(
                (left, right) =>
                    compareText(left.name, right.name) ||
                    compareText(left.directory, right.directory)
            ),
        ownership: [...input.ownership]
            .map((group) => ({
                owner: group.owner,
                tables: [...group.tables].sort((left, right) =>
                    compareText(left.table, right.table)
                ),
            }))
            .sort((left, right) => compareText(left.owner, right.owner)),
    }
}

/** Markdown link to a repo-relative source path, relative to `fromFile`. */
export function sourceLink(fromFile: string, toFile: string, line = 1): string {
    const from = normalizePath(fromFile)
    const to = normalizePath(toFile)
    const target = posix.relative(posix.dirname(from), to)
    const fragment = line > 1 ? `#L${String(line)}` : ''
    const label = `${to}${line > 1 ? `:${String(line)}` : ''}`
    return `[${label}](<${target}${fragment}>)`
}

function escapeCell(value: string): string {
    return cell(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|')
}

function cell(value: string): string {
    return collapseCell(value)
}

function code(value: string): string {
    return `\`${value.replace(/`/g, "'")}\``
}

/** Render the deterministic Markdown catalogue. */
export function formatCatalogue(
    model: CatalogueModel,
    fromFile = CATALOGUE_PATH
): string {
    const catalogue = buildCatalogueModel(model)
    const out: string[] = []
    out.push(
        `<!-- GENERATED by \`bun --bun scripts/gen-docs-catalogue.ts\` — do not edit. Re-run with source changes; verify with \`--check\`. -->`,
        '',
        '# Source-linked feature, route, contract and ownership catalogue',
        '',
        'Derived from live repository sources; every row links back to the file it came from.',
        '',
        `- Roadmaps and integration records: ${code('docs/feature-wave/[A-Z]00-roadmap.md')}, ${code('docs/feature-wave/*-integration.md')}`,
        `- Dashboard routes: ${code('apps/dashboard/src/app/**/route.info.ts')}`,
        `- Contract packages: ${code('packages/contracts/*/index.ts')}`,
        `- Table ownership: ${code(OWNERSHIP_SOURCE)}`,
        ''
    )

    out.push('## Feature waves', '')
    if (catalogue.roadmaps.length === 0) {
        out.push('_No wave roadmaps found._', '')
    }
    for (const roadmap of catalogue.roadmaps) {
        out.push(
            `### ${roadmap.title}`,
            '',
            `Source: ${sourceLink(fromFile, roadmap.source, roadmap.line)}`,
            '',
            '| Bundle | Features | Slots | Integration record | Source |',
            '| --- | --- | --- | --- | --- |'
        )
        for (const bundle of roadmap.bundles) {
            const record = catalogue.integrations.find(
                (item) => item.bundle === bundle.bundle
            )
            const recordCell =
                record === undefined
                    ? '—'
                    : sourceLink(fromFile, record.source, record.line)
            out.push(
                `| ${code(bundle.bundle)} | ${escapeCell(bundle.features)} | ${escapeCell(bundle.slots || '—')} | ${recordCell} | ${sourceLink(fromFile, bundle.source, bundle.line)} |`
            )
        }
        out.push('')
    }

    out.push('## Integration records', '')
    if (catalogue.integrations.length === 0) {
        out.push('_No integration records found._', '')
    } else {
        out.push('| Bundle | Record | Source |', '| --- | --- | --- |')
        for (const record of catalogue.integrations) {
            out.push(
                `| ${code(record.bundle)} | ${escapeCell(record.title)} | ${sourceLink(fromFile, record.source, record.line)} |`
            )
        }
        out.push('')
    }

    out.push('## Dashboard routes', '')
    out.push(
        `${String(catalogue.routes.length)} route.info.ts definition(s). The route path is the app-folder path with route groups such as ${code('(app)')} removed.`,
        '',
        '| Path | Name | Page | Layout | Source |',
        '| --- | --- | --- | --- | --- |'
    )
    for (const route of catalogue.routes) {
        out.push(
            `| ${code(route.path)} | ${escapeCell(route.name)} | ${route.page ? 'yes' : 'no'} | ${route.layout ? 'yes' : 'no'} | ${sourceLink(fromFile, route.source, route.line)} |`
        )
    }
    out.push('')

    const moduleCount = catalogue.contracts.reduce(
        (count, pkg) => count + pkg.modules.length,
        0
    )
    out.push('## Contract packages and modules', '')
    out.push(
        `${String(catalogue.contracts.length)} package(s), ${String(moduleCount)} relative barrel export(s). Test specs are not included.`,
        '',
        '| Package | Export | Source |',
        '| --- | --- | --- |'
    )
    for (const pkg of catalogue.contracts) {
        for (const module of pkg.modules) {
            out.push(
                `| ${code(pkg.name)} | ${code(module.specifier)} | ${sourceLink(fromFile, module.source, module.line)} |`
            )
        }
        if (pkg.modules.length === 0) {
            out.push(
                `| ${code(pkg.name)} | — | ${sourceLink(fromFile, pkg.barrel, 1)} |`
            )
        }
    }
    out.push('')

    const tableCount = catalogue.ownership.reduce(
        (count, group) => count + group.tables.length,
        0
    )
    out.push('## Table ownership', '')
    out.push(
        `${String(tableCount)} declared table(s) across ${String(catalogue.ownership.length)} owner(s), from ${code(OWNERSHIP_SOURCE)}.`,
        '',
        '| Owner | Tables |',
        '| --- | --- |'
    )
    for (const group of catalogue.ownership) {
        out.push(`| ${code(group.owner)} | ${String(group.tables.length)} |`)
    }
    out.push('')
    for (const group of catalogue.ownership) {
        out.push(
            `### ${code(group.owner)} — ${String(group.tables.length)} table(s)`,
            '',
            `Source: ${sourceLink(fromFile, OWNERSHIP_SOURCE, 1)}`,
            '',
            '| Table | Access | Source |',
            '| --- | --- | --- |'
        )
        for (const table of group.tables) {
            out.push(
                `| ${code(table.table)} | ${escapeCell(table.access)} | ${sourceLink(fromFile, table.source, table.line)} |`
            )
        }
        out.push('')
    }

    return `${out.join('\n').trimEnd()}\n`
}

function walkFiles(
    root: string,
    directory: string,
    predicate: (name: string) => boolean
): string[] {
    const base = join(root, directory)
    if (!existsSync(base)) return []
    const results: string[] = []
    const visit = (current: string): void => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            if (entry.name === 'node_modules' || entry.name.startsWith('.'))
                continue
            const full = join(current, entry.name)
            if (entry.isDirectory()) visit(full)
            else if (entry.isFile() && predicate(entry.name)) {
                results.push(
                    normalizePath(
                        posix.join(
                            directory,
                            full.slice(base.length + 1).replace(/\\/g, '/')
                        )
                    )
                )
            }
        }
    }
    visit(base)
    return results.sort(compareText)
}

function resolveContractModule(
    root: string,
    packageDirectory: string,
    specifier: string
): string | undefined {
    const base = posix.normalize(posix.join(packageDirectory, specifier))
    for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
        const full = join(root, candidate)
        if (existsSync(full) && statSync(full).isFile()) return candidate
    }
    return undefined
}

function readContracts(root: string): ContractPackage[] {
    const base = join(root, CONTRACTS_DIR)
    if (!existsSync(base)) return []
    const packages: ContractPackage[] = []
    for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const directory = `${CONTRACTS_DIR}/${entry.name}`
        const barrelPath = join(root, directory, 'index.ts')
        const packageJsonPath = join(root, directory, 'package.json')
        if (!existsSync(barrelPath) || !existsSync(packageJsonPath)) continue
        const packageJson = JSON.parse(
            readFileSync(packageJsonPath, 'utf8')
        ) as { name?: unknown }
        const name =
            typeof packageJson.name === 'string' ? packageJson.name : directory
        const source = readFileSync(barrelPath, 'utf8')
        const modules = parseContractExports(source).map((item) => {
            const resolved = resolveContractModule(
                root,
                directory,
                item.specifier
            )
            return resolved === undefined
                ? {
                      specifier: item.specifier,
                      source: `${directory}/index.ts`,
                      line: item.line,
                  }
                : {
                      specifier: item.specifier,
                      source: resolved,
                      line: 1,
                  }
        })
        packages.push({
            name,
            directory,
            barrel: `${directory}/index.ts`,
            modules,
        })
    }
    return packages.sort(
        (left, right) =>
            compareText(left.name, right.name) ||
            compareText(left.directory, right.directory)
    )
}

/** Read the live tree and derive the full catalogue model. */
export function generateCatalogueModel(root: string = ROOT): CatalogueModel {
    const roadmapFiles = readdirSync(join(root, FEATURE_WAVE_DIR))
        .filter((name) => /^[A-Z]00-roadmap\.md$/.test(name))
        .sort(compareText)
    const roadmaps = roadmapFiles.map((name) => {
        const file = `${FEATURE_WAVE_DIR}/${name}`
        return parseRoadmapFile(readFileSync(join(root, file), 'utf8'), file)
    })

    const integrationFiles = readdirSync(join(root, FEATURE_WAVE_DIR))
        .filter((name) => name.endsWith('-integration.md'))
        .sort(compareText)
    const integrations = integrationFiles.map((name) => {
        const file = `${FEATURE_WAVE_DIR}/${name}`
        return parseIntegrationDoc(readFileSync(join(root, file), 'utf8'), file)
    })

    const routeFiles = walkFiles(
        root,
        DASHBOARD_APP_DIR,
        (name) => name === 'route.info.ts'
    )
    const routes = routeFiles.map((file) =>
        parseRouteInfo(readFileSync(join(root, file), 'utf8'), file)
    )

    const ownershipSource = readFileSync(join(root, OWNERSHIP_SOURCE), 'utf8')
    const allTables = [
        ...Object.keys(TABLE_OWNERSHIP),
        ...SHARED_TABLES.map((entry) => entry.table),
        ...INFRASTRUCTURE_TABLES.map((entry) => entry.table),
    ]
    const ownershipLines = findOwnershipLines(ownershipSource, allTables)
    const ownership = deriveOwnershipGroups(
        TABLE_OWNERSHIP,
        SHARED_TABLES,
        INFRASTRUCTURE_TABLES,
        OWNERSHIP_SOURCE,
        ownershipLines
    )

    return buildCatalogueModel({
        roadmaps,
        integrations,
        routes,
        contracts: readContracts(root),
        ownership,
    })
}

export function generateCatalogueText(root: string = ROOT): string {
    return formatCatalogue(generateCatalogueModel(root))
}

function usage(): string {
    return [
        'Usage: bun --bun scripts/gen-docs-catalogue.ts [--write | --check]',
        '  --write  write docs/feature-catalogue.md (default)',
        '  --check  fail (exit 1) when the committed catalogue is stale; read-only',
    ].join('\n')
}

function main(argv: readonly string[]): number {
    let check = false
    let write = false
    for (const arg of argv) {
        if (arg === '--check') check = true
        else if (arg === '--write') write = true
        else if (arg === '--help' || arg === '-h') {
            console.log(usage())
            return 0
        } else {
            console.error(`Unknown argument: ${arg}\n${usage()}`)
            return 2
        }
    }
    if (check && write) {
        console.error(`Choose one of --check or --write, not both.\n${usage()}`)
        return 2
    }

    const output = join(ROOT, CATALOGUE_PATH)
    const content = generateCatalogueText(ROOT)

    if (check) {
        if (!existsSync(output)) {
            console.error(
                `FAIL: ${CATALOGUE_PATH} is missing. Run \`bun --bun scripts/gen-docs-catalogue.ts\` and review the diff.`
            )
            return 1
        }
        const committed = readFileSync(output, 'utf8')
        if (committed !== content) {
            const committedLines = committed.split('\n')
            const freshLines = content.split('\n')
            const differingLine =
                committedLines.findIndex(
                    (line, index) => line !== freshLines[index]
                ) + 1
            console.error(
                `FAIL: ${CATALOGUE_PATH} is stale (first difference at line ${String(differingLine || 1)}).`
            )
            console.error(
                'Regenerate with `bun --bun scripts/gen-docs-catalogue.ts` and commit the result with the source change.'
            )
            return 1
        }
        console.log(`PASS: ${CATALOGUE_PATH} is up to date.`)
        return 0
    }

    writeFileSync(output, content)
    console.log(`WROTE ${CATALOGUE_PATH} (${String(content.length)} bytes).`)
    return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
