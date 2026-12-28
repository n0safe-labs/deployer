#!/usr/bin/env bun
/**
 * Shrink-only ratchet for direct database access from the BFF.
 *
 * ── RULES ───────────────────────────────────────────────────────────────────
 * Scans BFF production source (apps/api/tier/bff/src, excluding *.spec.*,
 * *.test.* and *-spec.*) and the static runtime import closure reachable from
 * the BFF entrypoints (main.ts, bff.module.ts). Violations per file:
 *
 * - drizzle-orm: runtime imports of `drizzle-orm` / `drizzle-orm/*`.
 * - schema-runtime-import: runtime imports/values from `@deployer/schema*`.
 *   Type-only imports (`import type`) and inline `type` specifiers are ignored.
 * - database-port: references to DatabasePort, DatabaseModule or
 *   DatabaseProbeService.
 * - db-call: calls/uses `storage(`, `databaseTransaction(` or `.db.execute`.
 *
 * The closure follows relative imports, BFF tsconfig aliases (`@/*` with
 * `@/core/*`, `@/config/*`, `@/auth`, `@/e2e-harness/*` mapped to shared),
 * `@deployer/shared` exports, re-exports, dynamic imports and `require`.
 * Type-only imports/export types are not loaded at runtime and are not followed.
 * Unresolved local/relative/alias/shared imports fail the check.
 *
 * Comments and string literals are masked before matching so they do not
 * produce false positives.
 *
 * ── LEDGER ──────────────────────────────────────────────────────────────────
 * JSON map keyed by `<repo-relative-path>#<category>`:
 *   { "count": number, "details": string[], "reason": string }
 * Keys and details are sorted; the file has a trailing newline.
 *
 * - New violations fail.
 * - Stale ledger entries (removed/shrunk violations or outdated details) fail.
 * - `--write` regenerates the ledger sorted/deduplicated. It is the only mode
 *   that mutates the ledger file.
 *
 * Usage: `bun --bun scripts/check-bff-db-boundary.ts [--write]`
 */
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_LEDGER = resolve(SCRIPTS_DIR, 'bff-db-boundary.ledger.json')
const BFF_REL = 'apps/api/tier/bff/src'
const SHARED_ROOT_REL = 'apps/api/shared'
const SHARED_REL = 'apps/api/shared/src'
const ENTRYPOINTS = [
    'apps/api/tier/bff/src/main.ts',
    'apps/api/tier/bff/src/bff.module.ts',
] as const

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage'])
const TEST_FILE = /(?:\.spec\.|\.test\.|-spec\.)/

export type ViolationCategory =
    | 'drizzle-orm'
    | 'schema-runtime-import'
    | 'database-port'
    | 'db-call'

const REASONS: Readonly<Record<ViolationCategory, string>> = {
    'drizzle-orm':
        'BFF must not runtime-import drizzle-orm; DB access belongs to the owning service',
    'schema-runtime-import':
        'BFF must not import runtime values from @deployer/schema; use service contracts',
    'database-port':
        'BFF must not reference DatabasePort, DatabaseModule or DatabaseProbeService',
    'db-call':
        'BFF must not call storage(), databaseTransaction() or .db.execute; DB access belongs to the owning service',
}

export type Violation = {
    readonly category: ViolationCategory
    readonly count: number
    readonly details: string[]
}

export type LedgerEntry = {
    readonly count: number
    readonly details: string[]
    readonly reason: string
}

export type Ledger = Record<string, LedgerEntry>

export type UnresolvedImport = {
    readonly file: string
    readonly specifier: string
    readonly kind: string
}

export type ScanStats = {
    readonly bffFiles: number
    readonly closureFiles: number
    readonly sharedClosureFiles: number
    readonly sharedViolationFiles: number
    readonly violationEntries: number
    readonly violationOccurrences: number
    readonly categories: Record<
        string,
        { readonly entries: number; readonly occurrences: number }
    >
}

export type ScanResult = {
    readonly ledger: Ledger
    readonly unresolved: UnresolvedImport[]
    readonly stats: ScanStats
    readonly bffFiles: string[]
    readonly closureFiles: string[]
    readonly sharedViolationFiles: string[]
    readonly violations: Array<{
        readonly file: string
        readonly violations: Violation[]
    }>
}

export type DriftItem = {
    readonly key: string
    readonly kind: 'new' | 'stale'
    readonly message: string
}

export type LedgerDrift = {
    readonly newEntries: DriftItem[]
    readonly staleEntries: DriftItem[]
}

export type CheckResult = {
    readonly exitCode: number
    readonly text: string
    readonly scan: ScanResult
    readonly drift: LedgerDrift
    readonly wrote: boolean
}

type ModuleRef = {
    readonly specifier: string
    readonly kind: 'import' | 'reexport' | 'dynamic' | 'require'
    readonly typeOnly: boolean
    readonly names: string[]
}

// ── masking helpers ──────────────────────────────────────────────────────────

export function maskComments(src: string): string {
    const out: string[] = []
    let i = 0
    while (i < src.length) {
        const c = src[i]
        const n = src[i + 1]
        if (c === '"' || c === "'" || c === '`') {
            out.push(c)
            i++
            while (i < src.length && src[i] !== c) {
                if (src[i] === '\\' && i + 1 < src.length) {
                    out.push(src[i], src[i + 1])
                    i += 2
                    continue
                }
                out.push(src[i])
                i++
            }
            if (i < src.length) {
                out.push(c)
                i++
            }
            continue
        }
        if (c === '/' && n === '/') {
            while (i < src.length && src[i] !== '\n') {
                out.push(' ')
                i++
            }
            continue
        }
        if (c === '/' && n === '*') {
            out.push(' ', ' ')
            i += 2
            while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
                out.push(src[i] === '\n' ? '\n' : ' ')
                i++
            }
            if (i < src.length) {
                out.push(' ', ' ')
                i += 2
            }
            continue
        }
        out.push(c)
        i++
    }
    return out.join('')
}

/** Replace string/template literal contents (and quotes) with spaces. */
export function maskLiterals(commentMasked: string): string {
    const out: string[] = []
    let i = 0
    while (i < commentMasked.length) {
        const c = commentMasked[i]
        if (c === '"' || c === "'" || c === '`') {
            const quote = c
            out.push(' ')
            i++
            while (i < commentMasked.length && commentMasked[i] !== quote) {
                if (commentMasked[i] === '\\' && i + 1 < commentMasked.length) {
                    out.push(' ', commentMasked[i + 1] === '\n' ? '\n' : ' ')
                    i += 2
                    continue
                }
                out.push(commentMasked[i] === '\n' ? '\n' : ' ')
                i++
            }
            if (i < commentMasked.length) {
                out.push(' ')
                i++
            }
            continue
        }
        out.push(c)
        i++
    }
    return out.join('')
}

// ── module reference parser ──────────────────────────────────────────────────

function isIdentChar(ch: string | undefined): boolean {
    return ch !== undefined && /[A-Za-z0-9_$]/.test(ch)
}

function skipWs(src: string, i: number): number {
    while (i < src.length && /\s/.test(src[i] ?? '')) i++
    return i
}

function skipStringLiteral(src: string, i: number): number {
    const quote = src[i]
    i++
    while (i < src.length) {
        if (src[i] === '\\') {
            i += 2
            continue
        }
        if (src[i] === quote) return i + 1
        i++
    }
    return i
}

function readStringLiteral(
    src: string,
    i: number
): { value: string; end: number } | null {
    const quote = src[i]
    if (quote !== '"' && quote !== "'" && quote !== '`') return null
    let j = i + 1
    let value = ''
    while (j < src.length) {
        if (src[j] === '\\') {
            value += src[j + 1] ?? ''
            j += 2
            continue
        }
        if (src[j] === quote) return { value, end: j + 1 }
        value += src[j]
        j++
    }
    return null
}

function parseModuleClause(
    clause: string,
    forceType: boolean
): { typeOnly: boolean; names: string[] } {
    if (forceType) return { typeOnly: true, names: [] }
    const trimmed = clause.trim()
    const names: string[] = []
    const braceIdx = trimmed.indexOf('{')
    let head = trimmed
    let inner: string | null = null
    if (braceIdx !== -1) {
        head = trimmed
            .slice(0, braceIdx)
            .replace(/,\s*$/, '')
            .trim()
        const close = trimmed.lastIndexOf('}')
        inner = trimmed.slice(braceIdx + 1, close === -1 ? undefined : close)
    }
    let runtime = false
    if (head) {
        if (head.startsWith('*')) {
            names.push(head.split(/\s+as\s+/)[0]!.trim())
        } else {
            names.push(head.split(/\s+as\s+/)[0]!.trim())
        }
        runtime = true
    }
    let namedAny = false
    if (inner !== null) {
        for (const raw of inner.split(',')) {
            const part = raw.trim()
            if (!part) continue
            namedAny = true
            if (/^type\s+/.test(part)) continue
            runtime = true
            const name = part.split(/\s+as\s+/)[0]!.trim()
            if (name) names.push(name)
        }
    }
    if (!runtime && namedAny) return { typeOnly: true, names: [] }
    return { typeOnly: false, names }
}

function readFromClause(
    masked: string,
    fromPos: number
): { clause: string; specifier: string; end: number } | null {
    const rest = masked.slice(fromPos)
    const match = /^([\s\S]*?)\bfrom\s*(['"])([^'"]+)\2/.exec(rest)
    if (!match) return null
    return {
        clause: match[1] ?? '',
        specifier: match[3] ?? '',
        end: fromPos + match[0].length,
    }
}

export function collectModuleRefs(source: string): ModuleRef[] {
    const masked = maskComments(source)
    const refs: ModuleRef[] = []
    let i = 0
    while (i < masked.length) {
        const c = masked[i]
        if (c === '"' || c === "'" || c === '`') {
            i = skipStringLiteral(masked, i)
            continue
        }
        if (!isIdentChar(c)) {
            i++
            continue
        }
        const start = i
        while (i < masked.length && isIdentChar(masked[i])) i++
        const word = masked.slice(start, i)
        if (word === 'require') {
            let p = skipWs(masked, i)
            if (masked[p] === '(') {
                p = skipWs(masked, p + 1)
                const literal = readStringLiteral(masked, p)
                if (literal) {
                    refs.push({
                        specifier: literal.value,
                        kind: 'require',
                        typeOnly: false,
                        names: ['require'],
                    })
                    i = literal.end
                }
            }
            continue
        }
        if (word !== 'import' && word !== 'export') continue
        const previous = masked.slice(0, start).match(/[^\s]$/)?.[0]
        if (previous === '.') continue
        let p = skipWs(masked, i)
        if (masked[p] === '.') continue // import.meta
        if (word === 'import') {
            let forceType = false
            if (
                masked.startsWith('type', p) &&
                !isIdentChar(masked[p + 4]) &&
                /\s/.test(masked[p + 4] ?? '')
            ) {
                const q = skipWs(masked, p + 4)
                if (
                    masked[q] === '{' ||
                    masked[q] === '*' ||
                    isIdentChar(masked[q])
                ) {
                    forceType = true
                    p = q
                }
            }
            if (masked[p] === '(') {
                const literal = readStringLiteral(masked, skipWs(masked, p + 1))
                if (literal) {
                    const before = masked.slice(0, start)
                    const typeOnly = /\btypeof\s*$/.test(before)
                    refs.push({
                        specifier: literal.value,
                        kind: 'dynamic',
                        typeOnly,
                        names: ['dynamic'],
                    })
                    i = literal.end
                }
                continue
            }
            if (masked[p] === '"' || masked[p] === "'") {
                const literal = readStringLiteral(masked, p)
                if (literal) {
                    refs.push({
                        specifier: literal.value,
                        kind: 'import',
                        typeOnly: false,
                        names: [],
                    })
                    i = literal.end
                }
                continue
            }
            if (
                masked[p] === '{' ||
                masked[p] === '*' ||
                isIdentChar(masked[p])
            ) {
                const from = readFromClause(masked, p)
                if (from) {
                    const parsed = parseModuleClause(from.clause, forceType)
                    refs.push({
                        specifier: from.specifier,
                        kind: 'import',
                        typeOnly: parsed.typeOnly,
                        names: parsed.names,
                    })
                    i = from.end
                }
            }
            continue
        }
        // export
        let forceType = false
        if (
            masked.startsWith('type', p) &&
            !isIdentChar(masked[p + 4]) &&
            /\s/.test(masked[p + 4] ?? '')
        ) {
            const q = skipWs(masked, p + 4)
            if (masked[q] === '{' || masked[q] === '*') {
                forceType = true
                p = q
            }
        }
        if (masked[p] !== '{' && masked[p] !== '*') continue
        const from = readFromClause(masked, p)
        if (!from) continue
        const parsed = parseModuleClause(from.clause, forceType)
        refs.push({
            specifier: from.specifier,
            kind: 'reexport',
            typeOnly: parsed.typeOnly,
            names: parsed.names,
        })
        i = from.end
    }
    return refs
}

// ── source violation scanner ─────────────────────────────────────────────────

export function findSourceViolations(source: string): Violation[] {
    const accum = new Map<
        ViolationCategory,
        { count: number; details: Set<string> }
    >()
    const add = (category: ViolationCategory, detail: string): void => {
        const entry = accum.get(category) ?? {
            count: 0,
            details: new Set<string>(),
        }
        entry.count++
        entry.details.add(detail)
        accum.set(category, entry)
    }

    for (const ref of collectModuleRefs(source)) {
        if (ref.typeOnly) continue
        if (
            ref.specifier === 'drizzle-orm' ||
            ref.specifier.startsWith('drizzle-orm/')
        ) {
            add('drizzle-orm', ref.specifier)
        }
        if (
            ref.specifier === '@deployer/schema' ||
            ref.specifier.startsWith('@deployer/schema/')
        ) {
            add('schema-runtime-import', ref.specifier)
        }
    }

    const code = maskLiterals(maskComments(source))
    for (const match of code.matchAll(
        /\b(PlatformDatabasePort|DatabasePort|DatabaseModule|DatabaseProbeService)\b/g
    )) {
        add('database-port', match[1]!)
    }
    for (const match of code.matchAll(/(?<![\w$])storage\s*\(/g)) {
        add('db-call', 'storage(')
    }
    for (const match of code.matchAll(
        /(?<![\w$])databaseTransaction\s*\(/g
    )) {
        add('db-call', 'databaseTransaction(')
    }
    for (const match of code.matchAll(/(?<![\w$])db\s*\.\s*execute\b/g)) {
        add('db-call', '.db.execute')
    }

    return [...accum.entries()]
        .map(([category, entry]) => ({
            category,
            count: entry.count,
            details: [...entry.details].sort(),
        }))
        .sort((a, b) => (a.category < b.category ? -1 : 1))
}

// ── filesystem / import resolution ───────────────────────────────────────────

function toPosix(path: string): string {
    return path.split(sep).join('/')
}

function isInside(file: string, dir: string): boolean {
    const rel = relative(dir, file)
    return rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep)
}

function listBffFiles(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name) || entry.name === '__tests__') {
                continue
            }
            listBffFiles(path, out)
        } else if (
            entry.isFile() &&
            entry.name.endsWith('.ts') &&
            !TEST_FILE.test(entry.name)
        ) {
            out.push(path)
        }
    }
    return out
}

function tryFile(base: string): string | null {
    const candidates = [base]
    if (/\.(?:js|mjs|cjs)$/.test(base)) {
        candidates.push(
            base.replace(/\.(?:js|mjs|cjs)$/, '.ts'),
            base.replace(/\.(?:js|mjs|cjs)$/, '.tsx')
        )
    }
    candidates.push(
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.mts`,
        `${base}.cts`,
        resolve(base, 'index.ts'),
        resolve(base, 'index.tsx'),
        resolve(base, 'index.js')
    )
    for (const candidate of candidates) {
        try {
            if (existsSync(candidate) && statSync(candidate).isFile()) {
                return resolve(candidate)
            }
        } catch {
            /* unreadable candidate - try next */
        }
    }
    return null
}

type SharedExports = {
    exact: Map<string, string>
    patterns: Array<{ prefix: string; suffix: string; target: string }>
    main?: string
}

function pickExportTarget(value: unknown): string | null {
    if (typeof value === 'string') return value
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const key of ['types', 'import', 'default', 'bun', 'require']) {
            const found = pickExportTarget(
                (value as Record<string, unknown>)[key]
            )
            if (found) return found
        }
    }
    return null
}

function loadSharedExports(sharedDir: string): SharedExports | null {
    const pkgPath = join(sharedDir, 'package.json')
    if (!existsSync(pkgPath)) return null
    try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
            exports?: unknown
            main?: string
        }
        const exact = new Map<string, string>()
        const patterns: Array<{
            prefix: string
            suffix: string
            target: string
        }> = []
        if (typeof pkg.exports === 'string') {
            exact.set('.', pkg.exports)
        } else if (pkg.exports && typeof pkg.exports === 'object') {
            const entries = Array.isArray(pkg.exports)
                ? pkg.exports.map((item, index) => [
                      `./${String(index)}`,
                      item,
                  ])
                : Object.entries(pkg.exports as Record<string, unknown>)
            for (const [key, value] of entries) {
                const target = pickExportTarget(value)
                if (!target) continue
                if (key.includes('*')) {
                    const [prefix = '', suffix = ''] = key.split('*')
                    patterns.push({ prefix, suffix, target })
                } else {
                    exact.set(key, target)
                }
            }
        }
        patterns.sort(
            (a, b) =>
                b.prefix.length - a.prefix.length ||
                (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0)
        )
        return { exact, patterns, main: pkg.main }
    } catch {
        return null
    }
}

function resolveSharedSpecifier(
    specifier: string,
    sharedDir: string,
    exportsMap: SharedExports | null
): string | null {
    const subpath =
        specifier === '@deployer/shared'
            ? '.'
            : `.${specifier.slice('@deployer/shared'.length)}`
    if (exportsMap) {
        const exact = exportsMap.exact.get(subpath)
        if (exact) {
            const found = tryFile(resolve(sharedDir, exact))
            if (found) return found
        }
        for (const pattern of exportsMap.patterns) {
            if (
                subpath.length >=
                    pattern.prefix.length + pattern.suffix.length &&
                subpath.startsWith(pattern.prefix) &&
                subpath.endsWith(pattern.suffix)
            ) {
                const rest = subpath.slice(
                    pattern.prefix.length,
                    subpath.length - pattern.suffix.length
                )
                const target = resolve(
                    sharedDir,
                    pattern.target.replace(/\*/g, rest)
                )
                const found = tryFile(target)
                if (found) return found
            }
        }
        if (subpath === '.' && exportsMap.main) {
            return tryFile(resolve(sharedDir, exportsMap.main))
        }
        return null
    }
    // Conventional fallback for minimal fixtures with no package.json.
    if (subpath === '.') return tryFile(resolve(sharedDir, 'src/index.ts'))
    if (subpath === './server') {
        return tryFile(resolve(sharedDir, 'src/server/index.ts'))
    }
    if (subpath === './auth') return tryFile(resolve(sharedDir, 'src/auth.ts'))
    return tryFile(resolve(sharedDir, 'src', subpath.slice(2)))
}

type ResolveContext = {
    readonly root: string
    readonly bffSrc: string
    readonly sharedDir: string
    readonly sharedSrc: string
    readonly sharedExports: SharedExports | null
}

function resolveBffAlias(
    specifier: string,
    ctx: ResolveContext
): string | null {
    const rest = specifier.slice(2)
    if (rest === 'auth') return tryFile(join(ctx.sharedSrc, 'auth.ts'))
    if (rest.startsWith('core/')) {
        return tryFile(join(ctx.sharedSrc, 'core', rest.slice('core/'.length)))
    }
    if (rest.startsWith('config/')) {
        return tryFile(
            join(ctx.sharedSrc, 'config', rest.slice('config/'.length))
        )
    }
    if (rest.startsWith('e2e-harness/')) {
        return tryFile(
            join(
                ctx.sharedSrc,
                'e2e-harness',
                rest.slice('e2e-harness/'.length)
            )
        )
    }
    return tryFile(join(ctx.bffSrc, rest))
}

function resolveImport(
    specifier: string,
    fromFile: string,
    ctx: ResolveContext
): { local: boolean; resolved: string | null } {
    if (specifier.startsWith('.')) {
        return {
            local: true,
            resolved: tryFile(resolve(dirname(fromFile), specifier)),
        }
    }
    if (specifier.startsWith('@/')) {
        const resolved = isInside(fromFile, ctx.bffSrc)
            ? resolveBffAlias(specifier, ctx)
            : null
        return { local: true, resolved }
    }
    if (specifier.startsWith('~/')) {
        return { local: true, resolved: null }
    }
    if (
        specifier === '@deployer/shared' ||
        specifier.startsWith('@deployer/shared/')
    ) {
        return {
            local: true,
            resolved: resolveSharedSpecifier(
                specifier,
                ctx.sharedDir,
                ctx.sharedExports
            ),
        }
    }
    return { local: false, resolved: null }
}

// ── ledger / scan ────────────────────────────────────────────────────────────

function sortObjectKeys<T>(object: Record<string, T>): Record<string, T> {
    const sorted: Record<string, T> = {}
    for (const key of Object.keys(object).sort()) sorted[key] = object[key]!
    return sorted
}

export function formatLedger(ledger: Ledger): string {
    const sorted: Ledger = {}
    for (const key of Object.keys(ledger).sort()) {
        const entry = ledger[key]!
        sorted[key] = {
            count: entry.count,
            details: [...new Set(entry.details)].sort(),
            reason: entry.reason,
        }
    }
    return `${JSON.stringify(sorted, null, 4)}\n`
}

export function parseLedger(text: string): Ledger {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('ledger must be a JSON object keyed by path#category')
    }
    const ledger: Ledger = {}
    for (const key of Object.keys(parsed as Record<string, unknown>).sort()) {
        const raw = (parsed as Record<string, unknown>)[key]
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new Error(`ledger entry ${key} must be an object`)
        }
        const entry = raw as Record<string, unknown>
        if (
            typeof entry.count !== 'number' ||
            !Number.isInteger(entry.count) ||
            entry.count < 0
        ) {
            throw new Error(
                `ledger entry ${key}.count must be a non-negative integer`
            )
        }
        if (
            !Array.isArray(entry.details) ||
            !entry.details.every((detail) => typeof detail === 'string')
        ) {
            throw new Error(
                `ledger entry ${key}.details must be an array of strings`
            )
        }
        if (typeof entry.reason !== 'string') {
            throw new Error(`ledger entry ${key}.reason must be a string`)
        }
        ledger[key] = {
            count: entry.count,
            details: [...new Set(entry.details as string[])].sort(),
            reason: entry.reason,
        }
    }
    return ledger
}

function categoryOfKey(key: string): string {
    return key.slice(key.lastIndexOf('#') + 1)
}

export function compareLedger(
    current: Ledger,
    baseline: Ledger
): LedgerDrift {
    const newEntries: DriftItem[] = []
    const staleEntries: DriftItem[] = []
    const keys = [...new Set([...Object.keys(current), ...Object.keys(baseline)])].sort()
    for (const key of keys) {
        const cur = current[key]
        const base = baseline[key]
        if (!base && cur) {
            newEntries.push({
                key,
                kind: 'new',
                message: `new violation: ${key} (count ${String(cur.count)}; details: ${cur.details.join(', ')})`,
            })
            continue
        }
        if (!cur && base) {
            staleEntries.push({
                key,
                kind: 'stale',
                message: `stale ledger entry: ${key} (recorded count ${String(base.count)}, now absent)`,
            })
            continue
        }
        if (!cur || !base) continue
        const currentDetails = new Set(cur.details)
        const baseDetails = new Set(base.details)
        const addedDetails = cur.details.filter((d) => !baseDetails.has(d))
        const removedDetails = base.details.filter((d) => !currentDetails.has(d))
        if (cur.count > base.count || addedDetails.length > 0) {
            newEntries.push({
                key,
                kind: 'new',
                message: `new violation: ${key} (count ${String(base.count)} -> ${String(cur.count)}${
                    addedDetails.length > 0
                        ? `; added details: ${addedDetails.join(', ')}`
                        : ''
                })`,
            })
        }
        if (
            cur.count < base.count ||
            removedDetails.length > 0 ||
            cur.reason !== base.reason
        ) {
            staleEntries.push({
                key,
                kind: 'stale',
                message: `stale ledger entry: ${key} (count ${String(base.count)} -> ${String(cur.count)}${
                    removedDetails.length > 0
                        ? `; removed details: ${removedDetails.join(', ')}`
                        : ''
                }${cur.reason !== base.reason ? '; reason changed' : ''})`,
            })
        }
    }
    return { newEntries, staleEntries }
}

export function scanDbBoundary(root: string): ScanResult {
    const bffSrc = resolve(root, BFF_REL)
    const sharedDir = resolve(root, SHARED_ROOT_REL)
    const sharedSrc = resolve(root, SHARED_REL)
    const ctx: ResolveContext = {
        root,
        bffSrc,
        sharedDir,
        sharedSrc,
        sharedExports: loadSharedExports(sharedDir),
    }

    const bffFilesAbs = listBffFiles(bffSrc).sort()
    const unresolved: UnresolvedImport[] = []

    const closure = new Set<string>()
    const queue: string[] = []
    for (const entrypoint of ENTRYPOINTS) {
        const absolute = resolve(root, entrypoint)
        if (!existsSync(absolute)) {
            unresolved.push({
                file: entrypoint,
                specifier: entrypoint,
                kind: 'entrypoint-missing',
            })
            continue
        }
        if (!closure.has(absolute)) {
            closure.add(absolute)
            queue.push(absolute)
        }
    }

    const contentCache = new Map<string, string>()
    const read = (file: string): string => {
        const cached = contentCache.get(file)
        if (cached !== undefined) return cached
        const text = readFileSync(file, 'utf8')
        contentCache.set(file, text)
        return text
    }

    while (queue.length > 0) {
        const current = queue.pop()!
        const source = read(current)
        const fromRel = toPosix(relative(root, current))
        for (const ref of collectModuleRefs(source)) {
            if (ref.typeOnly) continue
            const { local, resolved } = resolveImport(
                ref.specifier,
                current,
                ctx
            )
            if (!local) continue
            if (!resolved) {
                unresolved.push({
                    file: fromRel,
                    specifier: ref.specifier,
                    kind: ref.kind,
                })
                continue
            }
            if (!closure.has(resolved)) {
                closure.add(resolved)
                queue.push(resolved)
            }
        }
    }

    const closureFilesAbs = [...closure].sort()
    const allFiles = new Set<string>([...bffFilesAbs, ...closureFilesAbs])
    const orderedFiles = [...allFiles].sort((a, b) => {
        const ra = toPosix(relative(root, a))
        const rb = toPosix(relative(root, b))
        return ra < rb ? -1 : ra > rb ? 1 : 0
    })

    const ledgerUnsorted: Ledger = {}
    const violations: Array<{ file: string; violations: Violation[] }> = []
    const sharedViolationFiles: string[] = []
    for (const file of orderedFiles) {
        const rel = toPosix(relative(root, file))
        const source = read(file)
        const found = findSourceViolations(source)
        if (found.length === 0) continue
        violations.push({ file: rel, violations: found })
        if (isInside(file, sharedSrc)) sharedViolationFiles.push(rel)
        for (const violation of found) {
            ledgerUnsorted[`${rel}#${violation.category}`] = {
                count: violation.count,
                details: violation.details,
                reason: REASONS[violation.category],
            }
        }
    }
    const ledger = sortObjectKeys(ledgerUnsorted)

    const uniqueUnresolved = [
        ...new Map(
            unresolved.map((item) => [
                `${item.file}\u0000${item.kind}\u0000${item.specifier}`,
                item,
            ])
        ).values(),
    ].sort((a, b) => {
        if (a.file !== b.file) return a.file < b.file ? -1 : 1
        if (a.specifier !== b.specifier) {
            return a.specifier < b.specifier ? -1 : 1
        }
        if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1
        return 0
    })

    const categories: Record<
        string,
        { entries: number; occurrences: number }
    > = {}
    let violationOccurrences = 0
    for (const key of Object.keys(ledger)) {
        const entry = ledger[key]!
        const category = categoryOfKey(key)
        const current = categories[category] ?? {
            entries: 0,
            occurrences: 0,
        }
        current.entries++
        current.occurrences += entry.count
        categories[category] = current
        violationOccurrences += entry.count
    }

    return {
        ledger,
        unresolved: uniqueUnresolved,
        stats: {
            bffFiles: bffFilesAbs.length,
            closureFiles: closureFilesAbs.length,
            sharedClosureFiles: closureFilesAbs.filter((file) =>
                isInside(file, sharedSrc)
            ).length,
            sharedViolationFiles: sharedViolationFiles.length,
            violationEntries: Object.keys(ledger).length,
            violationOccurrences,
            categories: sortObjectKeys(categories),
        },
        bffFiles: bffFilesAbs.map((file) =>
            toPosix(relative(root, file))
        ),
        closureFiles: closureFilesAbs.map((file) =>
            toPosix(relative(root, file))
        ),
        sharedViolationFiles: sharedViolationFiles.sort(),
        violations,
    }
}

function summaryLines(scan: ScanResult): string[] {
    const s = scan.stats
    const lines = [
        `BFF files scanned: ${String(s.bffFiles)}`,
        `Closure files: ${String(s.closureFiles)} (shared: ${String(s.sharedClosureFiles)}, shared with violations: ${String(s.sharedViolationFiles)})`,
        `Violation entries: ${String(s.violationEntries)} (occurrences: ${String(s.violationOccurrences)})`,
    ]
    const categoryKeys = Object.keys(s.categories)
    if (categoryKeys.length > 0) {
        lines.push(
            `Categories: ${categoryKeys
                .map(
                    (category) =>
                        `${category}=${String(s.categories[category]!.entries)} entries/${String(s.categories[category]!.occurrences)} occurrences`
                )
                .join(', ')}`
        )
    } else {
        lines.push('Categories: none')
    }
    if (scan.sharedViolationFiles.length > 0) {
        lines.push(
            `Shared legacy DB modules in closure: ${scan.sharedViolationFiles.join(', ')}`
        )
    }
    return lines
}

export function runCheck(options: {
    readonly root?: string
    readonly ledgerPath?: string
    readonly write?: boolean
} = {}): CheckResult {
    const root = resolve(options.root ?? resolve(SCRIPTS_DIR, '..'))
    const ledgerPath = resolve(options.ledgerPath ?? DEFAULT_LEDGER)
    const write = options.write === true
    const scan = scanDbBoundary(root)
    const lines: string[] = []

    if (write) {
        mkdirSync(dirname(ledgerPath), { recursive: true })
        writeFileSync(ledgerPath, formatLedger(scan.ledger))
    }

    let baseline: Ledger = {}
    let baselineExists = existsSync(ledgerPath)
    if (baselineExists) {
        baseline = parseLedger(readFileSync(ledgerPath, 'utf8'))
    }

    const drift = write
        ? { newEntries: [], staleEntries: [] }
        : baselineExists
          ? compareLedger(scan.ledger, baseline)
          : {
                newEntries: Object.keys(scan.ledger).map((key) => ({
                    key,
                    kind: 'new' as const,
                    message: `no baseline ledger at ${ledgerPath}; violation ${key} is unrecorded (run with --write to record current state)`,
                })),
                staleEntries: [],
            }
    if (!baselineExists) baseline = {}

    lines.push(...summaryLines(scan))
    lines.push(
        `Ledger path: ${toPosix(relative(root, ledgerPath))}${write ? ' (written)' : ''}`
    )

    if (scan.unresolved.length > 0) {
        lines.push(`Unresolved local imports: ${String(scan.unresolved.length)}`)
        for (const item of scan.unresolved) {
            lines.push(
                `  ${item.file}: ${item.kind} "${item.specifier}" -> unresolved`
            )
        }
    }

    const unresolvedFail = scan.unresolved.length > 0
    let exitCode = 0

    if (write) {
        lines.push(
            `WROTE: ${String(Object.keys(scan.ledger).length)} ledger entries${unresolvedFail ? ' (but unresolved local imports remain)' : ''}`
        )
        if (unresolvedFail) exitCode = 1
    } else if (drift.newEntries.length > 0 || drift.staleEntries.length > 0) {
        exitCode = 1
        if (drift.newEntries.length > 0) {
            lines.push(
                `New violations: ${String(drift.newEntries.length)} (not allowed)`
            )
            for (const item of drift.newEntries) {
                lines.push(`  ${item.message}`)
            }
        }
        if (drift.staleEntries.length > 0) {
            lines.push(
                `Stale ledger entries: ${String(drift.staleEntries.length)} (run with --write to shrink/update)`
            )
            for (const item of drift.staleEntries) {
                lines.push(`  ${item.message}`)
            }
        }
    } else if (!unresolvedFail) {
        lines.push(
            `PASS: no new BFF DB-boundary violations (${String(Object.keys(baseline).length)} recorded entries)`
        )
    }

    if (unresolvedFail) {
        lines.push(
            `FAIL: ${String(scan.unresolved.length)} unresolved local/relative/alias/shared import(s) in BFF closure`
        )
        exitCode = 1
    }

    lines.push(
        `Ledger: ${String(Object.keys(scan.ledger).length)} entries, ${String(Object.keys(scan.ledger).reduce((sum, key) => sum + (scan.ledger[key]?.count ?? 0), 0))} occurrences`
    )
    lines.push(
        `Categories: ${
            Object.keys(scan.stats.categories).length > 0
                ? Object.keys(scan.stats.categories)
                      .map(
                          (category) =>
                              `${category}: ${String(scan.stats.categories[category]!.entries)}`
                      )
                      .join(', ')
                : 'none'
        }`
    )

    return {
        exitCode,
        text: lines.join('\n'),
        scan,
        drift,
        wrote: write,
    }
}

function main(): number {
    const write = process.argv.includes('--write')
    const result = runCheck({ write })
    console.log(result.text)
    return result.exitCode
}

if (import.meta.main) process.exit(main())
